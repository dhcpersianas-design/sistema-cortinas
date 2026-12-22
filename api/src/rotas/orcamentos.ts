import { createHash, randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { contentDisposition, nomeArquivoSeguro, nomeDoPdf } from '../orcamentos/nome-arquivo.js';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import { registrarVisualizacaoCusto } from '../auditoria/servico.js';
import { conferirSenha, HASH_FALSO } from '../auth/senha.js';
import { mensagemErro } from '../cadastros/campos.js';
import { linkWhatsapp } from '../cadastros/validacao.js';
import { parametro } from '../catalogo/parametros.js';
import { documentoEntrada } from '../orcamentos/esquemas.js';
import {
  documentoPublico, ErroOrcamento, lerCabecalho, lerDocumento, liberar, marcarQuente, mudarStatus, noEscopo, novaVersao,
  parametrosMargem, salvarDocumento, tetoDoOrcamento, TRANSICOES,
} from '../orcamentos/servico.js';
import { dinheiroBR, montarProposta } from '../orcamentos/proposta.js';
import { gerarPdfDaLoja } from '../orcamentos/config-pdf.js';
import { regraCartao, regraCartaoParcelas } from '../financeiro/servico.js';
import { excluirOrcamento, exclusaoDoOrcamento } from '../orcamentos/exclusao.js';
import { ordenarPorImportancia, passaNoFiltro, situacaoOrcamento, type FiltroSituacao } from '@sistema/motor-calculo';

/**
 * Orçamentos (configurador por ambiente) e proposta em PDF.
 * VENDEDOR: só os próprios orçamentos, sem custo/margem (a menos que tenha "pode ver custos").
 * O app grava o orçamento inteiro com PUT /api/orcamentos/:id (online ou ao sincronizar a fila
 * offline); o servidor recalcula, rateia, aplica a trava de margem e audita.
 */

const uuid = z.uuid();
const filtros = z.object({
  q: z.string().trim().max(100).optional(),
  status: z.string().trim().max(30).optional(),
  /** Situação da lista (bolinhas). Padrão: ATIVOS (sem os arquivados "Não fechou"). */
  situacao: z.enum(['ATIVOS', 'ARQUIVADOS', 'TODOS', 'NAO_ENVIADO', 'AGUARDANDO_RETORNO', 'PEDIDO_FECHADO', 'NAO_FECHOU']).default('ATIVOS'),
  clienteId: z.uuid().optional(),
  limite: z.coerce.number().int().min(1).max(500).default(200),
});

const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');

export async function rotasOrcamentos(app: FastifyInstance) {
  const ver = { preHandler: exigir('orcamentos.proprios') };

  function falhar(res: FastifyReply, e: unknown) {
    if (e instanceof ErroOrcamento) return res.code(e.status).send({ erro: e.message, ...e.extra });
    throw e;
  }

  async function documento(req: FastifyRequest, id: string) {
    const doc = await lerDocumento(app.db, id);
    if (!doc || !noEscopo(req.usuario!, doc.c)) return null;
    // Teto de desconto: só para a tela de quem está negociando (nunca no PDF/WhatsApp).
    const teto = await tetoDoOrcamento(app.db, doc);
    // Margem em % do cartão sem juros só para quem pode ver custos.
    if (!pode(req.usuario!, 'custos.ver')) delete (teto.cartaoSemJuros as { margemPct?: string }).margemPct;
    return { ...documentoPublico(req.usuario!, doc), teto };
  }

  // ---------------------------------------------------------------- lista
  /**
   * Lista por importância (Gabriel, 30/11/2026): Não enviado > Aguardando retorno > Pedido fechado
   * (em produção, aguardando instalação, entregue) > Não fechou (arquivado, fora do padrão).
   */
  const soWhatsapp = { preHandler: exigir('whatsapp.enviar') };
  app.get('/api/orcamentos', ver, async (req, res) => {
    const f = filtros.safeParse(req.query);
    if (!f.success) return res.code(400).send({ erro: mensagemErro(f.error) });
    const u = req.usuario!;
    const { q, status, situacao, clienteId, limite } = f.data;
    const like = q ? `%${q}%` : null;
    const { rows } = await app.db.execute<{ status: string; pedidoStatus: string | null; instalacaoRealizada: string | null; atualizadoEm: string; quente: boolean }>(sql`
      SELECT o.id, o.codigo_sequencial AS codigo, o.versao, o.status, o.titulo, o.cliente_id AS "clienteId",
             c.nome_completo AS "clienteNome", u.nome AS "vendedorNome", u.perfil AS "vendedorPerfil", o.valor_total_venda AS total, o.semaforo,
             o.data_criacao AS "dataCriacao", o.atualizado_em AS "atualizadoEm", to_char(o.validade_ate, 'YYYY-MM-DD') AS "validadeAte",
             o.enviado_em AS "enviadoEm", o.motivo_perda AS "motivoPerda", o.quente,
             p.id AS "pedidoId", p.numero_pedido AS "pedidoNumero", p.status_operacional AS "pedidoStatus",
             to_char(p.data_previsao_entrega, 'YYYY-MM-DD') AS "previsaoEntrega",
             p.data_instalacao_agendada AS "instalacaoAgendada", p.data_instalacao_realizada AS "instalacaoRealizada",
             (SELECT COUNT(*)::int FROM orcamento_itens_compostos i WHERE i.orcamento_id = o.id) AS "qtdItens"
        FROM orcamentos o
        JOIN clientes c ON c.id = o.cliente_id
        JOIN usuarios u ON u.id = o.vendedor_id
        LEFT JOIN pedidos p ON p.grupo_orcamento_id = o.grupo_id
       WHERE o.loja_id = ${u.lojaId}
         AND (${pode(u, 'orcamentos.todos')}::boolean OR o.vendedor_id = ${u.id})
         AND o.versao = (SELECT MAX(versao) FROM orcamentos x WHERE x.grupo_id = o.grupo_id)
         AND (${status ?? null}::text IS NULL OR o.status::text = ${status ?? null})
         AND (${clienteId ?? null}::uuid IS NULL OR o.cliente_id = ${clienteId ?? null})
         AND (${like}::text IS NULL OR f_busca(c.nome_completo || ' ' || o.codigo_sequencial || ' ' || COALESCE(o.titulo, '') || ' ' || COALESCE(p.numero_pedido, '')) LIKE f_busca(${like}))
       ORDER BY o.atualizado_em DESC LIMIT 2000`);
    // Filtro com status antigo (?status=) mostra tudo daquele status, inclusive arquivados.
    const filtro: FiltroSituacao = status ? 'TODOS' : situacao;
    const lista = rows
      .map((r) => ({ ...r, ...situacaoOrcamento(r) }))
      .filter((r) => passaNoFiltro(r, filtro));
    return { orcamentos: ordenarPorImportancia(lista).slice(0, limite) };
  });

  /**
   * Pacote para a obra: orçamentos abertos do vendedor (versão mais nova) e os parâmetros que
   * o aparelho usa para calcular sem internet. O cálculo do aparelho é provisório.
   */
  app.get('/api/orcamentos/pacote-offline', ver, async (req) => {
    const u = req.usuario!;
    const { rows } = await app.db.execute<{ id: string }>(sql`
      SELECT o.id FROM orcamentos o
       WHERE o.loja_id = ${u.lojaId} AND (${pode(u, 'orcamentos.todos')}::boolean OR o.vendedor_id = ${u.id})
         AND o.status NOT IN ('APROVADO', 'PERDIDO', 'EXPIRADO')
         AND o.versao = (SELECT MAX(versao) FROM orcamentos x WHERE x.grupo_id = o.grupo_id)
       ORDER BY o.atualizado_em DESC LIMIT 100`);
    // Em lotes paralelos (a ordem da lista é mantida): antes eram 100 leituras em fila, uma depois da outra.
    const orcamentos = [];
    for (let i = 0; i < rows.length; i += 8) {
      const lote = await Promise.all(rows.slice(i, i + 8).map((r) => documento(req, r.id)));
      for (const doc of lote) if (doc) orcamentos.push(doc);
    }
    const p = await parametrosMargem(app.db, u.lojaId, u.id, null, 1);
    // Mesma regra de parametrosMargem: de 4x a 12x a taxa vai embutida para o cliente e não pesa na margem.
    const regra = await regraCartao(app.db, u.lojaId, 2);
    const { rows: taxas } = await app.db.execute(sql`
      SELECT forma_pagamento AS forma, parcelas,
             (CASE WHEN ${regra.ligado} AND forma_pagamento = 'CREDITO_PARCELADO' AND parcelas > ${regra.semJuros} THEN 0
                   ELSE taxa_mdr_pct + taxa_antecip_pct END)::text AS "taxaPct"
        FROM taxas_pagamento WHERE bandeira IN ('TODAS', 'VISA_MASTER')`);
    return {
      geradoEm: new Date().toISOString(),
      orcamentos,
      parametros: {
        limites: p.limites, aliquotaImpostoPct: p.aliquotaImpostoPct, comissaoPct: p.comissaoPct, descontoMaxPct: p.descontoMaxPct,
        taxas, cartao: await regraCartaoParcelas(app.db, u.lojaId), validadeDias: (await parametro(app.db, u.lojaId, 'VALIDADE_ORCAMENTO_DIAS')) ?? '15',
      },
    };
  });

  /** Parcelas do crédito (até 3x sem juros, depois taxa embutida): o app guarda para usar sem internet. */
  app.get('/api/orcamentos/regra-cartao', ver, async (req) => regraCartaoParcelas(app.db, req.usuario!.lojaId));

  // ---------------------------------------------------------------- um orçamento
  app.get<{ Params: { id: string } }>('/api/orcamentos/:id', ver, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const doc = await documento(req, req.params.id);
    if (!doc) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    if (pode(req.usuario!, 'custos.ver')) await registrarVisualizacaoCusto(app.db, req.usuario!, `Orçamento ${doc.codigo}`, req.ip, app.log);
    const transicoes = doc.versaoMaisNovaId === doc.id && !doc.aditivo ? TRANSICOES[doc.status] ?? [] : [];
    return {
      orcamento: doc, transicoes, podeAprovar: pode(req.usuario!, 'orcamentos.enviar') && transicoes.includes('PERDIDO') && doc.status !== 'RASCUNHO' && !doc.pedidoId,
      exclusao: await exclusaoDoOrcamento(app.db, req.usuario!, doc.grupoId),
    };
  });

  /**
   * Exclui o projeto (todas as versões). Perdido com motivo: quem vê o orçamento. Virou pedido:
   * só o ADMIN, com a senha de exclusão (SENHA_EXCLUSAO_PEDIDO). A regra vale aqui, não só na tela.
   */
  app.delete<{ Params: { id: string } }>('/api/orcamentos/:id', {
    ...ver, config: { rateLimit: { max: app.config.limiteLoginPorMinuto, timeWindow: '1 minute' } },
  }, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const corpo = z.object({ senha: z.string().max(200).optional() }).safeParse(req.body ?? {});
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    try {
      const r = await excluirOrcamento(app.db, req.usuario!, req.params.id, corpo.data.senha, app.config.senhaExclusaoPedido ?? '1234');
      return { excluido: true, ...r };
    } catch (e) { return falhar(res, e); }
  });

  /** Cria ou grava o orçamento inteiro (é também a sincronização do que foi feito offline). */
  app.put<{ Params: { id: string } }>('/api/orcamentos/:id', ver, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(400).send({ erro: 'Identificador inválido.' });
    const corpo = documentoEntrada.safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    try {
      const r = await salvarDocumento(app.db, req.usuario!, req.params.id, corpo.data);
      const doc = await documento(req, r.id);
      return res.code(r.novaVersao ? 201 : 200).send({ orcamento: doc, ...r });
    } catch (e) { return falhar(res, e); }
  });

  app.get<{ Params: { id: string } }>('/api/orcamentos/:id/versoes', ver, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const c = await lerCabecalho(app.db, req.params.id);
    if (!c || !noEscopo(req.usuario!, c)) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const { rows } = await app.db.execute(sql`
      SELECT id, versao, status, valor_total_venda AS total, semaforo, data_criacao AS "dataCriacao",
             enviado_em AS "enviadoEm", congelado_em AS "congeladoEm"
        FROM orcamentos WHERE grupo_id = ${c.grupoId} ORDER BY versao DESC`);
    return { versoes: rows };
  });

  app.get<{ Params: { id: string } }>('/api/orcamentos/:id/auditoria', ver, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const c = await lerCabecalho(app.db, req.params.id);
    if (!c || !noEscopo(req.usuario!, c)) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const verCusto = pode(req.usuario!, 'custos.ver');
    const { rows } = await app.db.execute<{ acao: string; descricao: string }>(sql`
      SELECT a.id, o.versao, a.acao, a.descricao, a.offline, a.criado_em AS "criadoEm", u.nome AS usuario
        FROM orcamento_auditoria a JOIN orcamentos o ON o.id = a.orcamento_id LEFT JOIN usuarios u ON u.id = a.usuario_id
       WHERE o.grupo_id = ${c.grupoId} ORDER BY a.criado_em DESC, a.id LIMIT 500`);
    // A liberação cita a margem: quem não vê custo vê só que foi liberado.
    return { eventos: rows.map((r) => (!verCusto && r.acao === 'LIBERACAO_MARGEM' ? { ...r, descricao: 'Liberado pelo administrador.' } : r)) };
  });

  app.post<{ Params: { id: string } }>('/api/orcamentos/:id/nova-versao', ver, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const corpo = z.object({ atualizarPrecos: z.boolean().default(false) }).safeParse(req.body ?? {});
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    try {
      const id = await novaVersao(app.db, req.usuario!, req.params.id, corpo.data.atualizarPrecos);
      return res.code(201).send({ orcamento: await documento(req, id) });
    } catch (e) { return falhar(res, e); }
  });

  /** Marca/desmarca "quente" (prestes a fechar): quem pode enviar proposta; só na versão mais nova e enquanto aguarda retorno. */
  app.post<{ Params: { id: string } }>('/api/orcamentos/:id/quente', ver, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const corpo = z.object({ quente: z.boolean() }).safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    try {
      await marcarQuente(app.db, req.usuario!, req.params.id, corpo.data.quente);
      return { quente: corpo.data.quente };
    } catch (e) { return falhar(res, e); }
  });

  app.post<{ Params: { id: string } }>('/api/orcamentos/:id/status', ver, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const corpo = z.object({
      status: z.enum(['ENVIADO', 'AGUARDANDO_MEDICAO', 'EM_NEGOCIACAO', 'PERDIDO']),
      motivoPerda: z.string().trim().max(120).optional(),
    }).safeParse(req.body);
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    try {
      await mudarStatus(app.db, req.usuario!, req.params.id, corpo.data.status, corpo.data.motivoPerda);
      return { orcamento: await documento(req, req.params.id) };
    } catch (e) { return falhar(res, e); }
  });

  /**
   * Liberação da trava de margem/desconto. O ADMIN logado libera direto; no aparelho do
   * vendedor, o ADMIN digita o e-mail e a senha dele (só com internet).
   */
  app.post<{ Params: { id: string } }>('/api/orcamentos/:id/liberar', {
    ...ver, config: { rateLimit: { max: app.config.limiteLoginPorMinuto, timeWindow: '1 minute' } },
  }, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const u = req.usuario!;
    let adminId = u.id;
    if (!pode(u, 'margem.liberar_vermelho')) {
      const corpo = z.object({ email: z.string().trim().toLowerCase().email(), senha: z.string().min(1).max(200) }).safeParse(req.body);
      if (!corpo.success) return res.code(400).send({ erro: 'Informe o e-mail e a senha do administrador.' });
      const { rows } = await app.db.execute<{ id: string; senhaHash: string; perfil: string; ativo: boolean; lojaId: string }>(sql`
        SELECT id, senha_hash AS "senhaHash", perfil, ativo, loja_id AS "lojaId" FROM usuarios WHERE email = ${corpo.data.email}`);
      const a = rows[0];
      const ok = await conferirSenha(corpo.data.senha, a?.senhaHash ?? HASH_FALSO);
      if (!a || !ok || !a.ativo || a.perfil !== 'ADMIN' || a.lojaId !== u.lojaId) {
        return res.code(403).send({ erro: 'E-mail ou senha de administrador incorretos.' });
      }
      adminId = a.id;
    }
    try {
      await liberar(app.db, u, req.params.id, adminId);
      return { orcamento: await documento(req, req.params.id) };
    } catch (e) { return falhar(res, e); }
  });

  // ---------------------------------------------------------------- proposta (PDF)
  async function enviarPdf(res: FastifyReply, id: string, detalhar: boolean) {
    const dados = await montarProposta(app.db, id, detalhar);
    if (!dados) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    // Empresa e layout escolhidos em "Configurar PDF" (padrão: o PDF de sempre).
    const [o] = (await app.db.execute(sql`SELECT loja_id AS "lojaId" FROM orcamentos WHERE id = ${id}`)).rows as { lojaId: string }[];
    const pdf = await gerarPdfDaLoja(app.db, o!.lojaId, dados);
    return res.header('content-type', 'application/pdf')
      .header('content-disposition', contentDisposition('inline', await nomeDoPdf(app.db, id)))
      .header('cache-control', 'no-store')
      .send(pdf);
  }

  app.get<{ Params: { id: string }; Querystring: { detalhar?: string } }>('/api/orcamentos/:id/proposta.pdf', { preHandler: exigir('proposta.pdf') }, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const doc = await documento(req, req.params.id);
    if (!doc) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    if (doc.liberacao.pendente) return res.code(409).send({ erro: 'Precisa da senha do administrador antes de gerar a proposta.', exigeLiberacao: true });
    return enviarPdf(res, doc.id, req.query.detalhar === '1');
  });

  /**
   * Link público do PDF para o WhatsApp (12.5). Só para versão enviada (congelada): o cliente
   * nunca vê um rascunho que ainda vai mudar. Vale até a validade do orçamento.
   */
  app.post<{ Params: { id: string } }>('/api/orcamentos/:id/link-publico', soWhatsapp, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const corpo = z.object({ detalhar: z.boolean().default(false), origem: z.url().optional() }).safeParse(req.body ?? {});
    if (!corpo.success) return res.code(400).send({ erro: mensagemErro(corpo.error) });
    const doc = await documento(req, req.params.id);
    if (!doc) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    if (doc.status === 'RASCUNHO') return res.code(409).send({ erro: 'Envie a proposta (congela a versão) antes de gerar o link para o cliente.' });
    const token = randomBytes(24).toString('base64url');
    await app.db.execute(sql`
      INSERT INTO orcamento_links_publicos (token_hash, orcamento_id, detalhar, criado_por_id, expira_em)
      VALUES (${hashToken(token)}, ${doc.id}, ${corpo.data.detalhar}, ${req.usuario!.id},
        GREATEST((SELECT validade_ate FROM orcamentos WHERE id = ${doc.id}) + 1, CURRENT_DATE + 1)::timestamptz)`);
    const caminho = `/api/propostas/${token}`;
    const url = corpo.data.origem ? new URL(caminho, corpo.data.origem).toString() : caminho;
    const msg = `Olá, ${doc.clienteNome.split(' ')[0]}! Segue a proposta ${doc.codigo}${doc.versao > 1 ? ` (versão ${doc.versao})` : ''} `
      + `no valor de ${dinheiroBR(doc.totais.totalPix)} à vista no PIX: ${url}`;
    return res.code(201).send({ caminho, url, whatsapp: linkWhatsapp(doc.clienteTelefone, msg), mensagem: msg });
  });

  /**
   * Envio pelo WhatsApp. Desde 01/12/2026 (Gabriel, item 03) vai SÓ o PDF, sem texto junto: o app
   * usa só `arquivo`/`pdf` e o `whatsapp` (wa.me sem texto, abre a conversa do cliente). A `mensagem`
   * continua na resposta para quem quiser copiar, mas o botão não manda.
   */
  app.post<{ Params: { id: string } }>('/api/orcamentos/:id/mensagem-whatsapp', soWhatsapp, async (req, res) => {
    if (!uuid.safeParse(req.params.id).success) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    const doc = await documento(req, req.params.id);
    if (!doc) return res.code(404).send({ erro: 'Orçamento não encontrado.' });
    if (doc.status === 'RASCUNHO') return res.code(409).send({ erro: 'Envie a proposta (congela a versão) antes de mandar para o cliente.' });
    const [loja] = (await app.db.execute(sql`SELECT nome FROM lojas WHERE id = ${req.usuario!.lojaId}`)).rows as { nome: string }[];
    const mensagem = mensagemProposta({
      cliente: doc.clienteNome, vendedor: req.usuario!.nome, loja: loja?.nome ?? null, codigo: doc.codigo, versao: doc.versao,
    });
    return {
      mensagem,
      whatsapp: linkWhatsapp(doc.clienteTelefone),
      arquivo: `${await nomeDoPdf(app.db, doc.id)}.pdf`,
      // Para o compartilhar do celular (WhatsApp estraga acento no nome do arquivo); o download/link mantém "versão".
      arquivoCompartilhar: `${nomeArquivoSeguro(await nomeDoPdf(app.db, doc.id))}.pdf`,
      pdf: `/api/orcamentos/${doc.id}/proposta.pdf`,
    };
  });

  // Público (sem login): o cliente abre o PDF pelo link.
  app.get<{ Params: { token: string } }>('/api/propostas/:token', {
    config: { rateLimit: { max: 60, timeWindow: '1 minute' } },
  }, async (req, res) => {
    if (!/^[A-Za-z0-9_-]{20,64}$/.test(req.params.token)) return res.code(404).send({ erro: 'Link inválido.' });
    const { rows } = await app.db.execute<{ orcamentoId: string; detalhar: boolean; codigo: string; versao: number }>(sql`
      UPDATE orcamento_links_publicos l SET acessos = acessos + 1
        FROM orcamentos o
       WHERE l.token_hash = ${hashToken(req.params.token)} AND l.expira_em > NOW() AND o.id = l.orcamento_id
      RETURNING l.orcamento_id AS "orcamentoId", l.detalhar, o.codigo_sequencial AS codigo, o.versao`);
    const l = rows[0];
    if (!l) return res.code(404).send({ erro: 'Link vencido ou inválido. Peça um novo ao vendedor.' });
    return enviarPdf(res, l.orcamentoId, l.detalhar);
  });
}

/** Texto de envio da proposta: cordial, sem valores e sem link (o PDF vai anexado). */
export function mensagemProposta(p: { cliente: string; vendedor: string; loja: string | null; codigo: string; versao: number }): string {
  const primeiro = (t: string) => t.trim().split(/\s+/)[0] ?? '';
  const quem = [primeiro(p.vendedor), p.loja ? `da ${p.loja}` : null].filter(Boolean).join(' ');
  return [
    `Olá, ${primeiro(p.cliente)}! Tudo bem?`,
    `Aqui é ${quem}.`,
    '',
    `Segue em anexo a proposta ${p.codigo}${p.versao > 1 ? ` (versão ${p.versao})` : ''} com o orçamento que você solicitou, para a sua conferência.`,
    'Fique à vontade para revisar com calma. Se tiver qualquer dúvida ou quiser ajustar algum item, é só me chamar por aqui.',
    '',
    'Obrigado pela confiança!',
  ].join('\n');
}
