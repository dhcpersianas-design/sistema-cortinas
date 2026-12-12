import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { and, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { coresDoProduto, d, ErroEntrada, type Produto } from '@sistema/motor-calculo';
import { clientes } from '../db/schema.js';
import { autenticarIntegracao, soAgente, soControle } from '../integracao/auth.js';
import {
  argsAdicionar, argsEditar, ErroIntegracao, juntarEdicao, montarItem, pedidoDoItem, validar,
} from '../integracao/itens.js';
import {
  condicoesDoDocumento, contexto, emFila, exigirRascunho, gravarItens, idPorCodigo, itensDoDocumento, lerNoEscopo, novoId, resposta,
  type Documento,
} from '../integracao/servico.js';
import { documentoOpcional, cepOpcional, mensagemErro, termoLike, textoOpcional, ufOpcional } from '../cadastros/campos.js';
import { formatarDocumento, formatarTelefone, normalizarTelefone, soDigitos } from '../cadastros/validacao.js';
import { carregarCategorias } from '../catalogo/categorias.js';
import { condicoes as esquemaCondicoes } from '../orcamentos/esquemas.js';
import { auditar, ErroOrcamento, liberar, mudarStatus, novaVersao, salvarDocumento, situacaoLiberacao } from '../orcamentos/servico.js';
import { montarProposta } from '../orcamentos/proposta.js';
import { gerarPdfDaLoja } from '../orcamentos/config-pdf.js';
import { contentDisposition, nomeDoPdf } from '../orcamentos/nome-arquivo.js';
import { chaveDireta } from '../chat/canais.js';
import { publicar } from '../chat/barramento.js';

/**
 * Integração com o vendedor técnico do WhatsApp (n8n + Chatwoot + Redis + Groq), Gabriel, 12/12/2026.
 * Documento de Orientação Técnica, seção 5: 10 Tools do agente + 3 rotas de controle (Nota Privada do Presidente).
 *
 * Regras invioláveis (Manual v3.0):
 *  - Todo preço vem do motor oficial (salvarDocumento); nada é calculado no n8n nem no Groq.
 *  - O agente só cria cliente e orçamento em RASCUNHO. Liberar margem/PIX e enviar (congelar) é só com o token de controle.
 *  - Resposta ao agente nunca leva custo, margem, cor do semáforo, teto de desconto nem taxa: só códigos neutros.
 */

const ehUuid = (s: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

/** UUID estável a partir de um texto (Idempotency-Key do n8n + rota): repetir a chamada não aplica duas vezes. */
function uuidDe(texto: string): string {
  const h = createHash('sha256').update(texto).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 0x3) | 0x8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
function chaveIdempotencia(req: FastifyRequest, uso: string, extra = ''): string | undefined {
  const k = String(req.headers['idempotency-key'] ?? '').trim();
  const prm = req.params as { ref?: string; itemId?: string };
  // O itemId (e o conteúdo do pedido, em `extra`) entram na chave: a mesma mensagem do n8n pode mexer em vários itens.
  return k ? uuidDe(`${uso}:${req.routeOptions.url}:${prm.ref ?? ''}:${prm.itemId ?? ''}:${extra}:${k.slice(0, 200)}`) : undefined;
}
const hashCorpo = (corpo: unknown) => createHash('sha256').update(JSON.stringify(corpo ?? null)).digest('hex').slice(0, 16);

/** Remove títulos internos entre colchetes ([...]) de textos que podem chegar ao cliente. */
const semInterno = (s: string | null | undefined) => (s ?? '').replace(/\s*\[[^\]]*\]/g, '').trim();

export async function rotasIntegracao(app: FastifyInstance) {
  await app.register(async (r) => {
    r.decorateRequest('integracao', null);
    r.addHook('onRequest', autenticarIntegracao(app));
    // Limite por token (não por IP: o n8n roda num IP só).
    r.addHook('onRoute', (rota) => {
      rota.config = {
        ...(rota.config as object),
        rateLimit: {
          max: app.config.integracao?.limitePorMinuto ?? 120, timeWindow: '1 minute',
          keyGenerator: (req: FastifyRequest) => createHash('sha256').update(String(req.headers.authorization ?? req.ip)).digest('hex'),
        },
      } as never;
    });

    function falhar(res: FastifyReply, e: unknown) {
      // Falhas 4xx da integração ficam no log do container da API (sem corpo nem token) para facilitar o diagnóstico.
      if (e instanceof ErroIntegracao || e instanceof ErroOrcamento || e instanceof ErroEntrada) {
        app.log.warn({ rota: res.request.routeOptions.url, metodo: res.request.method, status: 'status' in e ? e.status : 400, erro: e.message }, 'integracao: pedido recusado');
      }
      if (e instanceof ErroIntegracao) return res.code(e.status).send({ sucesso: false, erro: e.message, ...e.extra });
      if (e instanceof ErroOrcamento) return res.code(e.status).send({ sucesso: false, erro: e.message, ...e.extra });
      if (e instanceof ErroEntrada) return res.code(400).send({ sucesso: false, erro: e.message });
      throw e;
    }
    const u = (req: FastifyRequest) => req.usuario!;
    const completo = (req: FastifyRequest) => req.integracao?.escopo === 'CONTROLE';

    /** Aceita o id (UUID) ou o código (ORC-2026-0042 / 0042) do orçamento. */
    async function documentoDe(req: FastifyRequest, ref: string): Promise<Documento> {
      const id = ehUuid(ref) ? ref : await idPorCodigo(app.db, u(req), ref);
      return lerNoEscopo(app.db, u(req), id);
    }

    // ============================================================ 1. buscar_cliente
    r.get('/api/integracao/clientes', { preHandler: soAgente }, async (req, res) => {
      try {
        const q = validar(z.object({ whatsapp: z.string().trim().max(30).optional(), busca: z.string().trim().max(100).optional() }), req.query);
        const lojaId = u(req).lojaId;
        let linha: typeof clientes.$inferSelect | undefined;
        if (q.whatsapp) {
          const tel = normalizarTelefone(q.whatsapp);
          if (!tel) throw new ErroIntegracao('WhatsApp inválido: use DDD + número, só dígitos (ex.: 41999998888).');
          [linha] = await app.db.select().from(clientes).where(and(eq(clientes.lojaId, lojaId), eq(clientes.telefoneWhatsapp, tel)));
        }
        if (!linha && q.busca) {
          const dig = soDigitos(q.busca);
          [linha] = await app.db.select().from(clientes).where(and(eq(clientes.lojaId, lojaId),
            dig.length === 11 || dig.length === 14 ? eq(clientes.cpfCnpj, dig) : sql`${clientes.nomeBusca} LIKE f_busca(${termoLike(q.busca)})`))
            .orderBy(sql`${clientes.ativo} DESC`).limit(1);
        }
        if (!q.whatsapp && !q.busca) throw new ErroIntegracao('Informe o WhatsApp do cliente.');
        if (!linha) return { encontrado: false, cliente: null };
        // Cliente inativo: existe, mas não pode receber orçamento. O robô não reativa; quem decide é o supervisor.
        return { encontrado: true, cliente: await clientePublico(linha), ...(linha.ativo ? {} : { ativo: false, aviso: avisoInativo(linha.nomeCompleto) }) };
      } catch (e) { return falhar(res, e); }
    });

    const avisoInativo = (nome: string) =>
      `O cliente "${nome}" já existe, mas está INATIVO e não pode receber orçamento. Não cadastre de novo: acione o supervisor para reativar.`;

    async function clientePublico(c: typeof clientes.$inferSelect) {
      const { rows } = await app.db.execute(sql`
        SELECT DISTINCT ON (grupo_id) id, codigo_sequencial AS codigo, versao, status, data_criacao AS "dataCriacao"
          FROM orcamentos WHERE cliente_id = ${c.id} ORDER BY grupo_id, versao DESC`);
      const orcs = (rows as { id: string; codigo: string; versao: number; status: string; dataCriacao: string }[])
        .sort((a, b) => String(b.dataCriacao).localeCompare(String(a.dataCriacao))).slice(0, 5);
      const enderecoCompleto = Boolean(c.cep && c.logradouro && c.numero && c.bairro && c.cidade && c.uf);
      return {
        id: c.id, ativo: c.ativo, nome_completo: c.nomeCompleto, whatsapp: formatarTelefone(c.telefoneWhatsapp),
        cpf_cnpj: c.cpfCnpj ? formatarDocumento(c.cpfCnpj) : null, tipo_imovel: c.tipoImovel, como_conheceu: c.origemLead,
        endereco: { cep: c.cep, rua: c.logradouro, numero: c.numero, complemento: c.complemento, bairro: c.bairro, cidade: c.cidade, uf: c.uf, acesso_instalacao: c.obsAcessoInstalacao },
        cadastro_completo_para_link: Boolean(c.cpfCnpj) && enderecoCompleto,
        orcamentos_recentes: orcs.map((o) => ({ orcamento_id: o.id, codigo: o.codigo, versao: o.versao, status: o.status })),
      };
    }

    // ============================================================ 2. cadastrar_cliente
    const corpoCliente = z.object({
      nome_completo: z.string().trim().min(2, 'Informe o nome completo.').max(150),
      whatsapp: z.string().trim().min(8).max(30),
      cpf_cnpj: documentoOpcional,
      tipo_imovel: textoOpcional(30),
      como_conheceu: textoOpcional(60),
      endereco: z.object({
        cep: cepOpcional, rua: textoOpcional(160), numero: textoOpcional(20), complemento: textoOpcional(100),
        bairro: textoOpcional(100), cidade: textoOpcional(100), uf: ufOpcional, acesso_instalacao: textoOpcional(2000),
      }).partial().optional(),
    });
    r.post('/api/integracao/clientes', { preHandler: soAgente }, async (req, res) => {
      try {
        const b = validar(corpoCliente, req.body);
        const tel = normalizarTelefone(b.whatsapp);
        if (!tel) throw new ErroIntegracao('WhatsApp inválido: use DDD + número, só dígitos (ex.: 41999998888).');
        const robo = u(req);
        // WhatsApp é único por empresa: quem já existe é devolvido, sem duplicar.
        const [ja] = await app.db.select().from(clientes).where(and(eq(clientes.lojaId, robo.lojaId), eq(clientes.telefoneWhatsapp, tel)));
        if (ja && !ja.ativo) throw new ErroIntegracao(avisoInativo(ja.nomeCompleto), 409, { cliente_inativo: true, cliente_id: ja.id });
        if (ja) return res.code(200).send({ criado: false, cliente: await clientePublico(ja) });
        if (b.cpf_cnpj) {
          const [outro] = await app.db.select({ id: clientes.id }).from(clientes).where(and(eq(clientes.lojaId, robo.lojaId), eq(clientes.cpfCnpj, b.cpf_cnpj.digitos)));
          if (outro) throw new ErroIntegracao('Este CPF/CNPJ já está cadastrado com outro WhatsApp. Acione o supervisor.', 409);
        }
        const e = b.endereco ?? {};
        const [novo] = await app.db.insert(clientes).values({
          lojaId: robo.lojaId, nomeCompleto: b.nome_completo, telefoneWhatsapp: tel,
          cpfCnpj: b.cpf_cnpj?.digitos ?? null, tipoPessoa: b.cpf_cnpj?.tipo ?? 'PF',
          tipoImovel: b.tipo_imovel, origemLead: b.como_conheceu ?? 'WhatsApp',
          cep: e.cep ?? null, logradouro: e.rua ?? null, numero: e.numero ?? null, complemento: e.complemento ?? null,
          bairro: e.bairro ?? null, cidade: e.cidade ?? null, uf: e.uf ?? null, obsAcessoInstalacao: e.acesso_instalacao ?? null,
          vendedorResponsavelId: robo.id, criadoPorId: robo.id,
          atualizadoEm: sql`date_trunc('milliseconds', NOW())`,
        }).returning();
        return res.code(201).send({ criado: true, cliente: await clientePublico(novo!) });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 3. buscar_catalogo
    const TIPOS_CATALOGO = ['modelo_cortina', 'modelo_persiana', 'tecido', 'persiana', 'trilho', 'servico'] as const;
    r.get('/api/integracao/catalogo', async (req, res) => {
      try {
        const q = validar(z.object({
          tipo: z.enum(TIPOS_CATALOGO, { message: `Tipo de consulta: ${TIPOS_CATALOGO.join(', ')}.` }),
          q: z.string().trim().max(100).optional(),
        }), { tipo: (req.query as Record<string, unknown>)['tipo'] ?? (req.query as Record<string, unknown>)['tipo_consulta'], q: (req.query as Record<string, unknown>)['q'] ?? (req.query as Record<string, unknown>)['busca'] });
        const lojaId = u(req).lojaId;
        const { ctx, produtos } = await contexto(app.db, lojaId);
        const obter = (sku: string | null | undefined) => { if (!sku) return undefined; try { return ctx.catalogo.obter(sku); } catch { return undefined; } };
        const status = (p: Produto | undefined) => String(p?.disponibilidade?.status ?? 'DISPONIVEL').toLowerCase();
        const cores = (p: Produto | undefined) => coresDoProduto(p).filter((c) => c.alerta !== 'FORA_DE_LINHA').map((c) => (c.alerta === 'EM_FALTA' ? `${c.nome} (em falta)` : c.nome));
        const termo = q.q ? q.q.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase() : null;
        const casa = (...t: (string | null | undefined)[]) => !termo || t.some((x) => (x ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().includes(termo));
        if (q.tipo === 'modelo_cortina') {
          const { rows } = await app.db.execute(sql`SELECT id, nome, confeccao, tecido_sku AS "tecidoSku", secundario_sku AS "secundarioSku", trilho_sku AS "trilhoSku"
            FROM modelos_cortina WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' ORDER BY nome`);
          const itens = (rows as { id: string; nome: string; confeccao: string; tecidoSku: string; secundarioSku: string | null; trilhoSku: string }[])
            .filter((m) => status(obter(m.tecidoSku)) !== 'fora_de_linha' && casa(m.nome, obter(m.tecidoSku)?.nome))
            .slice(0, 30).map((m) => {
              const tec = obter(m.tecidoSku);
              return {
                modelo_id: m.id, nome: semInterno(m.nome), confeccao: m.confeccao,
                tecido: { sku: m.tecidoSku, nome: semInterno(tec?.nome), cores: cores(tec), status: status(tec) },
                forro: m.secundarioSku ? { sku: m.secundarioSku, nome: semInterno(obter(m.secundarioSku)?.nome), cores: cores(obter(m.secundarioSku)) } : null,
                motorizado: obter(m.trilhoSku)?.metadata?.['trilho_motorizado'] === true,
              };
            });
          return { tipo: q.tipo, total: itens.length, itens };
        }
        if (q.tipo === 'modelo_persiana') {
          const { rows } = await app.db.execute(sql`SELECT id, nome, sku, acionamento, lado_comando AS "ladoComando", modo_medida AS "modoMedida", possui_bando AS "possuiBando"
            FROM modelos_persiana WHERE loja_id = ${lojaId} AND ativo AND aprovacao = 'APROVADO' ORDER BY nome`);
          const itens = (rows as { id: string; nome: string; sku: string; acionamento: string; ladoComando: string; modoMedida: string; possuiBando: boolean }[])
            .filter((m) => status(obter(m.sku)) !== 'fora_de_linha' && casa(m.nome, obter(m.sku)?.nome))
            .slice(0, 30).map((m) => ({
              modelo_id: m.id, nome: semInterno(m.nome), persiana: { sku: m.sku, nome: semInterno(obter(m.sku)?.nome), cores: cores(obter(m.sku)), status: status(obter(m.sku)) },
              acionamento: m.acionamento === 'MOTORIZADO' ? 'Motorizada' : 'Manual', medida_padrao: m.modoMedida, bando: m.possuiBando,
            }));
          return { tipo: q.tipo, total: itens.length, itens };
        }
        const cats = new Map((await carregarCategorias(app.db, lojaId)).map((c) => [c.caminho, c]));
        const perfilDe = (p: Produto) => cats.get(String(p.categoria ?? ''))?.perfil ?? '';
        const filtro: Record<string, (p: Produto) => boolean> = {
          tecido: (p) => perfilDe(p) === 'TECIDO' || /^tecido/i.test(p.categoria ?? ''),
          persiana: (p) => perfilDe(p) === 'PERSIANA' || /^persiana/i.test(p.categoria ?? ''),
          trilho: (p) => perfilDe(p) === 'TRILHO' || /^trilho/i.test(p.categoria ?? '') || p.metadata?.['trilho_motorizado'] === true,
          servico: (p) => /^servi[cç]os/i.test(p.categoria ?? '') || ['INSTALACAO', 'CONFECCAO'].includes(perfilDe(p)),
        };
        const itens = produtos
          .filter((p) => filtro[q.tipo]!(p) && status(p) !== 'fora_de_linha' && casa(p.nome, p.sku, p.categoria))
          .slice(0, 40).map((p) => ({
            sku: p.sku, nome: semInterno(p.nome), categoria: p.categoria, unidade: p.unidade,
            preco_venda: Number(d(p.precoVendaUnitario).toFixed(2)),
            cores: cores(p), status: status(p),
            ...(p.disponibilidade?.previsao ? { previsao: p.disponibilidade.previsao } : {}),
            ...(q.tipo === 'tecido' ? { forro: Boolean(p.metadata?.['eh_forro']), largura_rolo_m: p.metadata?.['largura_rolo_m'] ?? null } : {}),
            ...(q.tipo === 'trilho' ? { motorizado: p.metadata?.['trilho_motorizado'] === true } : {}),
            ...(q.tipo === 'servico' && p.metadata?.['valor_a_combinar'] === true ? { valor_a_combinar: true } : {}),
          }));
        return { tipo: q.tipo, total: itens.length, itens };
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 4. criar_orcamento
    r.post('/api/integracao/orcamentos', { preHandler: soAgente }, async (req, res) => {
      try {
        const b = validar(z.object({
          cliente_id: z.string().trim().refine(ehUuid, 'cliente_id inválido: use o id retornado por buscar_cliente/cadastrar_cliente.'),
          projeto_obra: z.string().trim().max(120).optional(),
          observacoes_cliente: z.string().trim().max(4000).optional(),
          observacoes_internas: z.string().trim().max(4000).optional(),
        }), req.body);
        const [cli] = await app.db.select({ ativo: clientes.ativo, nome: clientes.nomeCompleto }).from(clientes).where(and(eq(clientes.id, b.cliente_id), eq(clientes.lojaId, u(req).lojaId)));
        if (cli && !cli.ativo) throw new ErroIntegracao(avisoInativo(cli.nome), 409, { cliente_inativo: true });
        const id = chaveIdempotencia(req, 'orc') ?? novoId();
        const ja = await app.db.execute(sql`SELECT 1 FROM orcamentos WHERE id = ${id}`);
        if (!ja.rows.length) {
          await salvarDocumento(app.db, u(req), id, {
            clienteId: b.cliente_id, titulo: b.projeto_obra ?? null, itens: [], atualizarPrecos: false, offline: false,
            condicoes: esquemaCondicoes.parse({ observacoesCliente: b.observacoes_cliente, observacoesInternas: b.observacoes_internas }),
          });
          await auditar(app.db, id, u(req).id, [{ acao: 'CRIADO_WHATSAPP', descricao: 'Orçamento aberto em rascunho pelo atendimento do WhatsApp.', detalhes: { origem: 'INTEGRACAO_WHATSAPP' } }]);
        }
        return res.code(201).send(await resposta(app.db, id));
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 5. adicionar_item_orcamento
    r.post<{ Params: { ref: string } }>('/api/integracao/orcamentos/:ref/itens', { preHandler: soAgente }, async (req, res) => {
      try {
        const p = validar(argsAdicionar, req.body);
        const chave = chaveIdempotencia(req, 'item', hashCorpo(req.body));
        const doc0 = await documentoDe(req, req.params.ref);
        return await emFila(doc0.c.grupoId, async () => {
          const doc = await lerNoEscopo(app.db, u(req), doc0.c.id);
          const itemId = chave ?? novoId();
          if (doc.itens.some((i) => i.id === itemId)) return res.code(200).send(await resposta(app.db, doc.c.id, { extra: { item_id: itemId, repetido: true } }));
          exigirRascunho(doc);
          const { ctx, produtos } = await contexto(app.db, doc.c.lojaId, doc.c.tabelaComercial === 1);
          const item = await montarItem(ctx, itemId, p);
          await gravarItens(app.db, u(req), doc, [...itensDoDocumento(doc), item], produtos, null, chave);
          return res.code(201).send(await resposta(app.db, doc.c.id, { extra: { item_id: itemId } }));
        });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 6. editar_item_orcamento
    r.patch<{ Params: { ref: string; itemId: string } }>('/api/integracao/orcamentos/:ref/itens/:itemId', { preHandler: soAgente }, async (req, res) => {
      try {
        const ed = validar(argsEditar, req.body);
        const doc0 = await documentoDe(req, req.params.ref);
        return await emFila(doc0.c.grupoId, async () => {
          const doc = await lerNoEscopo(app.db, u(req), doc0.c.id);
          exigirRascunho(doc);
          const itens = itensDoDocumento(doc);
          const antigo = itens.find((i) => i.id === req.params.itemId);
          if (!antigo) throw new ErroIntegracao('Item não encontrado neste orçamento. Leia o orçamento para ver os item_id.', 404);
          const { ctx, produtos } = await contexto(app.db, doc.c.lojaId, doc.c.tabelaComercial === 1);
          const novo = await montarItem(ctx, antigo.id, juntarEdicao(pedidoDoItem(antigo), ed), antigo);
          await gravarItens(app.db, u(req), doc, itens.map((i) => (i.id === antigo.id ? novo : i)), produtos,
            { acao: 'ITEM_EDITADO_WHATSAPP', descricao: `${novo.ambiente}: ${ed.motivo_alteracao}`, detalhes: { itemId: antigo.id } }, chaveIdempotencia(req, 'editar', hashCorpo(req.body)));
          return await resposta(app.db, doc.c.id, { extra: { item_id: antigo.id } });
        });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 7. remover_item_orcamento
    r.delete<{ Params: { ref: string; itemId: string } }>('/api/integracao/orcamentos/:ref/itens/:itemId', { preHandler: soAgente }, async (req, res) => {
      try {
        const b = validar(z.object({ motivo_remocao: z.string().trim().min(3, 'Informe o motivo da remoção.').max(200) }),
          { ...(req.query as object), ...((req.body && typeof req.body === 'object') ? req.body : {}) });
        const doc0 = await documentoDe(req, req.params.ref);
        return await emFila(doc0.c.grupoId, async () => {
          const doc = await lerNoEscopo(app.db, u(req), doc0.c.id);
          exigirRascunho(doc);
          const itens = itensDoDocumento(doc);
          const alvo = itens.find((i) => i.id === req.params.itemId);
          if (!alvo) throw new ErroIntegracao('Item não encontrado neste orçamento. Leia o orçamento para ver os item_id.', 404);
          const { produtos } = await contexto(app.db, doc.c.lojaId, doc.c.tabelaComercial === 1);
          await gravarItens(app.db, u(req), doc, itens.filter((i) => i.id !== alvo.id), produtos,
            { acao: 'ITEM_REMOVIDO_WHATSAPP', descricao: `${alvo.ambiente}: ${b.motivo_remocao}`, detalhes: { itemId: alvo.id } }, chaveIdempotencia(req, 'remover', hashCorpo(req.query)));
          return await resposta(app.db, doc.c.id);
        });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 8. criar_nova_versao
    r.post<{ Params: { ref: string } }>('/api/integracao/orcamentos/:ref/nova-versao', { preHandler: soAgente }, async (req, res) => {
      try {
        const b = validar(z.object({
          atualizar_precos_catalogo: z.boolean().default(false),
          motivo_nova_versao: z.string().trim().min(3, 'Informe o motivo da nova versão.').max(200),
        }), req.body);
        const doc = await documentoDe(req, req.params.ref);
        return await emFila(doc.c.grupoId, async () => {
          const ultimo = await lerNoEscopo(app.db, u(req), doc.c.versaoMaisNovaId);
          // Rascunho já aberto (ex.: repetição da chamada): devolve ele, sem abrir outra versão.
          if (ultimo.c.status === 'RASCUNHO' && !ultimo.c.congeladoEm) return res.code(200).send(await resposta(app.db, ultimo.c.id, { extra: { ja_era_rascunho: true } }));
          const id = await novaVersao(app.db, u(req), ultimo.c.id, b.atualizar_precos_catalogo);
          await auditar(app.db, id, u(req).id, [{ acao: 'NOVA_VERSAO_WHATSAPP', descricao: b.motivo_nova_versao, detalhes: { origem: 'INTEGRACAO_WHATSAPP' } }]);
          return res.code(201).send(await resposta(app.db, id));
        });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 9. gerar_pdf_rascunho (e o PDF oficial depois de enviado)
    r.get<{ Params: { ref: string }; Querystring: { mostrar_medidas?: string } }>('/api/integracao/orcamentos/:ref/pdf', async (req, res) => {
      try {
        const doc = await documentoDe(req, req.params.ref);
        // Rascunho para conferência sai mesmo com a margem vermelha: o PDF nunca mostra custo nem margem.
        const dados = (await montarProposta(app.db, doc.c.id, false))!;
        if (req.query.mostrar_medidas !== 'true' && doc.c.status === 'RASCUNHO') dados.ambientes = dados.ambientes.map((a) => ({ ...a, itens: a.itens.map((i) => ({ ...i, medidas: '' })) }));
        const pdf = await gerarPdfDaLoja(app.db, doc.c.lojaId, dados);
        return res.header('content-type', 'application/pdf')
          .header('content-disposition', contentDisposition('attachment', await nomeDoPdf(app.db, doc.c.id)))
          .header('x-orcamento-codigo', doc.c.codigo).header('x-orcamento-versao', String(doc.c.versao)).header('x-orcamento-status', doc.c.status)
          .header('cache-control', 'no-store')
          .send(pdf);
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ 10. notificar_supervisor
    const MOTIVOS = ['CONFERENCIA_PROPOSTA_PRONTA', 'ALERTA_CRITICO_FABRICANTE', 'MARGEM_AMARELA_OU_VERMELHA', 'PEDIDO_DESCONTO_EXTRA',
      'PRODUTO_FALTA_OU_SOB_CONSULTA', 'DUVIDA_TECNICA', 'CLIENTE_QUER_FECHAR_PEDIDO'] as const;
    r.post('/api/integracao/notificacoes-supervisor', { preHandler: soAgente }, async (req, res) => {
      try {
        const b = validar(z.object({
          orcamento_codigo: z.string().trim().min(1).max(40),
          versao: z.union([z.string(), z.number()]).optional(),
          motivo_acionamento: z.enum(MOTIVOS),
          cliente_nome: z.string().trim().max(150),
          resumo_itens_medidas: z.string().trim().max(4000),
          detalhe_alerta_ou_duvida: z.string().trim().max(4000),
          pdf_url: z.string().trim().max(500).optional(),
        }), req.body);
        const doc = await documentoDe(req, b.orcamento_codigo);
        const r1 = await resposta(app.db, doc.c.id, { completo: true });
        const ci = r1.controle_interno!;
        const brl = (v: number) => v.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
        const numero = doc.c.codigo.split('-').pop();
        const linhas = [
          `🔔 ${b.motivo_acionamento.replace(/_/g, ' ')} · ${doc.c.codigo} v${doc.c.versao} (${doc.c.status})`,
          `Cliente: ${b.cliente_nome || doc.c.clienteNome}`,
          '', 'Itens:', ...r1.itens.map((i) => `• ${i.ambiente}: ${i.descricao} = ${brl(i.valor)}`),
          '', `Total PIX: ${brl(r1.resumo_financeiro.total_pix)} (desconto ${r1.resumo_financeiro.desconto_pix_pct}%) · Cartão 4x: ${brl(r1.resumo_financeiro.total_cartao_4x)}`,
          `Semáforo: ${ci.semaforo_margem.toUpperCase()} · margem líquida ${ci.margem_liquida_pct.toFixed(2).replace('.', ',')}%`,
          ...(ci.precisa_liberacao_admin ? [`⚠️ Precisa de liberação: ${ci.motivos_liberacao.join(' ')}`] : []),
          ...(r1.supervisao.codigos.length ? [`Códigos: ${r1.supervisao.codigos.join(', ')}`] : []),
          ...r1.alertas_fabricante.filter((a) => a.severidade !== 'INFO').map((a) => `⚠️ ${a.ambiente}: [${a.severidade}] ${a.mensagem}`),
          '', `Resumo do agente: ${b.resumo_itens_medidas}`, `Detalhe: ${b.detalhe_alerta_ou_duvida}`,
          '', `Comandos: APROVAR ${numero} · DESC ${numero} 7 · REVISAR ${numero} [instrução]`,
        ];
        const nota = linhas.join('\n');
        await auditar(app.db, doc.c.id, u(req).id, [{ acao: 'SUPERVISOR_NOTIFICADO', descricao: `Presidente acionado pelo WhatsApp: ${b.motivo_acionamento}.`, detalhes: { origem: 'INTEGRACAO_WHATSAPP', motivo: b.motivo_acionamento } }]);
        // Aviso no Chat interno (conversa direta robô -> Presidente), sem custo nem margem.
        const adminId = app.config.integracao?.adminId;
        if (adminId && ehUuid(adminId)) {
          const robo = u(req);
          const conversa = chaveDireta(robo.id, adminId);
          const texto = `${doc.c.codigo} v${doc.c.versao} · ${b.cliente_nome || doc.c.clienteNome}: ${b.motivo_acionamento.replace(/_/g, ' ').toLowerCase()}. Total PIX ${brl(r1.resumo_financeiro.total_pix)}. Confira a Nota Privada no Chatwoot.`;
          const { rows } = await app.db.execute(sql`INSERT INTO chat_mensagens (loja_id, conversa, autor_id, autor_nome, autor_perfil, texto, mencoes, tem_anexo)
            VALUES (${robo.lojaId}, ${conversa}, ${robo.id}, ${robo.nome}, ${robo.perfil}, ${texto}, '{}'::uuid[], false) RETURNING id`);
          publicar({ tipo: 'msg', lojaId: robo.lojaId, conversa, dados: { id: String((rows[0] as { id: unknown }).id), mencoes: [] } });
        }
        return res.code(201).send({
          sucesso: true,
          // Só isto volta para o agente do WhatsApp (o n8n posta a nota sem passar pelo modelo).
          para_agente: { notificado: true, mensagem: 'Supervisor acionado. Avise o cliente que a proposta está em validação final e aguarde.' },
          etiqueta_chatwoot: 'aguardando_aprovacao_presidente',
          nota_privada: nota,
          whatsapp_presidente: nota,
          orcamento: r1,
        });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ A. leitura (modo REVISAR e Workflow 2)
    r.get<{ Params: { ref: string } }>('/api/integracao/orcamentos/:ref', async (req, res) => {
      try {
        const doc = await documentoDe(req, req.params.ref);
        return await resposta(app.db, doc.c.id, {
          completo: completo(req),
          extra: {
            editavel: doc.c.status === 'RASCUNHO' && !doc.c.congeladoEm && doc.c.versaoMaisNovaId === doc.c.id,
            versao_mais_nova_id: doc.c.versaoMaisNovaId,
            itens_detalhe: doc.itens.map((i) => ({ item_id: i.id, ...pedidoDoItem(i as never) })),
          },
        });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ B. condições (só controle)
    r.patch<{ Params: { ref: string } }>('/api/integracao/orcamentos/:ref/condicoes', { preHandler: soControle }, async (req, res) => {
      try {
        const b = validar(z.object({
          desconto_pix_pct: z.union([z.number(), z.string()]).transform((v) => Number(String(v).replace(',', '.'))).pipe(z.number().min(0).max(30)).optional(),
          prazo_entrega_dias: z.number().int().min(0).max(365).optional(),
          validade: z.iso.date().optional(),
          liberacao_administrador: z.boolean().default(false),
        }), req.body);
        const doc0 = await documentoDe(req, req.params.ref);
        return await emFila(doc0.c.grupoId, async () => {
          const doc = await lerNoEscopo(app.db, u(req), doc0.c.versaoMaisNovaId);
          exigirRascunho(doc);
          const admin = u(req);
          const cond = condicoesDoDocumento(admin, doc);
          if (b.desconto_pix_pct != null) { cond.descontoTipo = 'PERCENTUAL'; cond.descontoValor = String(b.desconto_pix_pct); }
          if (b.prazo_entrega_dias != null) cond.prazoEntregaDias = b.prazo_entrega_dias;
          if (b.validade) cond.validadeAte = b.validade;
          const r0 = await salvarDocumento(app.db, admin, doc.c.id, {
            clienteId: doc.c.clienteId, titulo: doc.c.titulo, condicoes: cond, itens: itensDoDocumento(doc), atualizarPrecos: false, offline: false,
          });
          await auditar(app.db, r0.id, admin.id, [{ acao: 'CONDICOES_NOTA_PRIVADA', descricao: 'Condições alteradas pelo Presidente (Nota Privada do Chatwoot).', detalhes: { origem: 'INTEGRACAO_WHATSAPP', ...b } }]);
          const atual = await lerNoEscopo(app.db, admin, r0.id);
          if (b.liberacao_administrador && situacaoLiberacao(atual.c).pendente) await liberar(app.db, admin, r0.id, admin.id);
          return await resposta(app.db, r0.id, { completo: true });
        });
      } catch (e) { return falhar(res, e); }
    });

    // ============================================================ C. enviar (só controle): congela e libera o PDF oficial
    r.post<{ Params: { ref: string } }>('/api/integracao/orcamentos/:ref/enviar', { preHandler: soControle }, async (req, res) => {
      try {
        const b = validar(z.object({ liberacao_administrador: z.boolean().default(false) }), req.body);
        const doc0 = await documentoDe(req, req.params.ref);
        return await emFila(doc0.c.grupoId, async () => {
          const admin = u(req);
          const doc = await lerNoEscopo(app.db, admin, doc0.c.versaoMaisNovaId);
          const pdf = { pdf_path: `/api/integracao/orcamentos/${doc.c.id}/pdf?mostrar_medidas=true` };
          if (doc.c.status !== 'RASCUNHO' || doc.c.congeladoEm) {
            if (doc.c.status === 'ENVIADO') return res.code(200).send(await resposta(app.db, doc.c.id, { completo: true, extra: { ja_enviado: true, ...pdf } }));
            throw new ErroIntegracao(`Orçamento ${doc.c.codigo} v${doc.c.versao} está ${doc.c.status}: não pode ser enviado.`, 409);
          }
          const lib = situacaoLiberacao(doc.c);
          if (lib.pendente) {
            if (!b.liberacao_administrador) throw new ErroIntegracao('Precisa de liberação do Presidente (margem vermelha ou PIX acima de 7%).', 409, { exige_liberacao: true, motivos: lib.motivos });
            await liberar(app.db, admin, doc.c.id, admin.id);
          }
          await mudarStatus(app.db, admin, doc.c.id, 'ENVIADO');
          await auditar(app.db, doc.c.id, admin.id, [{ acao: 'ENVIADO_NOTA_PRIVADA', descricao: 'Proposta aprovada pelo Presidente na Nota Privada do Chatwoot e enviada ao cliente pelo WhatsApp.', detalhes: { origem: 'INTEGRACAO_WHATSAPP' } }]);
          return res.code(200).send(await resposta(app.db, doc.c.id, { completo: true, extra: pdf }));
        });
      } catch (e) { return falhar(res, e); }
    });
  });
}
