import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import { mensagemErro, textoOpcional } from '../cadastros/campos.js';
import { avisosDeIntervalo } from '../agenda/intervalo.js';
import { ErroMedicao, agendarMedicao, cancelarMedicao, listarAgenda, montarMedicao, remarcarMedicao } from '../medicoes/servico.js';
import { ErroReuniao, cancelarReuniao, concluirReuniao, editarReuniao, lerReuniao, listarReunioes, marcarReuniao, type EntradaReuniao } from '../reunioes/servico.js';
import { listarTerceirizadosAgenda } from '../terceirizados/agenda.js';
import {
  ErroServico, cancelarServico, concluirServico, corpoServico, criarServico, data, editarServico, lerServico, listarServicos, type EntradaServico,
} from '../terceirizados/servico.js';
import { hojeLoja, somarDiasUteis } from '../pedidos/dias-uteis.js';
import { ehHttps } from '../api-externa/plugin.js';
import { comFuso, deSP, FUSO, paraSP } from '../api-externa/fuso.js';
import { concluirReserva, liberarReserva, reservar } from '../api-externa/idempotencia.js';
import { termoLike } from '../cadastros/campos.js';
import { soDigitos } from '../cadastros/validacao.js';
import { ErroOrcamento } from '../orcamentos/servico.js';
import { ErroIntegracao } from '../integracao/itens.js';
import { ErroEntrada } from '@sistema/motor-calculo';
import { registrarFase2 } from './api-v1-fase2.js';
import { registrarClientes } from './api-v1-clientes.js';
import { registrarRelatorioTerceirizados } from './api-v1-terceirizados.js';
import { registrarAgendaInteligente } from './api-v1-agenda-inteligente.js';
import { registrarFinanceiro2 } from './api-v1-financeiro2.js';
import { registrarAvisos } from './api-v1-avisos.js';
import { registrarSocial } from './api-v1-social.js';
import { registrarPedidos2 } from './api-v1-pedidos2.js';
import { registrarLinksSite } from './api-v1-links-site.js';
import { registrarModelosRoboApi } from './modelos-robo.js';
import { registrarEstoque } from './api-v1-estoque.js';
import { MANUAL_COMPLEMENTO_REFERE_SE } from './manual-sistema.js';
import { lerDocumentoApi } from './api-v1-docs.js';

/**
 * API da Gabrielly (Gabriel, 17/12/2026), Fase 1: serviços terceirizados, agenda e consulta de clientes.
 * Fachada fina sobre os MESMOS serviços e validações da tela (conflito de agenda, intervalo de 2h30, espelhamento na Agenda):
 * nada aqui contorna uma regra da tela. Autenticação: Bearer (api-externa/plugin.ts). Erros: { sucesso:false, codigo, mensagem, erro }.
 * Datas e horas em America/Sao_Paulo, com deslocamento explícito. Sem DELETE: cancelar sim, excluir não.
 */
class ErroApi extends Error {
  constructor(message: string, public status: number, public codigo: string, public extra: Record<string, unknown> = {}) { super(message); }
}

const uuid = z.uuid();
const dataTxt = data;
/** Aceita ISO com deslocamento ou hora local de São Paulo (sem deslocamento); sempre devolve ISO com deslocamento. */
const dataHoraSP = z.string().trim().transform((v, ctx) => {
  try {
    if (/(Z|[+-]\d{2}:?\d{2})$/i.test(v)) {
      const d = new Date(v);
      if (Number.isNaN(d.getTime())) throw new Error();
      return paraSP(d);
    }
    return deSP(v);
  } catch {
    ctx.addIssue({ code: 'custom', message: 'Data/hora inválida. Use 2026-12-18T14:00 (horário de São Paulo) ou com deslocamento, ex.: 2026-12-18T14:00:00-03:00.' });
    return z.NEVER;
  }
});
const horas = z.union([z.string(), z.number()]).nullish().transform((v, ctx) => {
  if (v === null || v === undefined || v === '') return null;
  const s = String(v).trim().replace(',', '.');
  if (!/^\d{1,2}(\.\d)?$/.test(s) || Number(s) <= 0 || Number(s) > 24) { ctx.addIssue({ code: 'custom', message: 'Duração inválida (em horas).' }); return z.NEVER; }
  return s;
});
const motivo = z.object({ motivo: z.string().trim().min(3, 'Diga o motivo do cancelamento.').max(200, 'O motivo tem no máximo 200 letras.') });

const CODIGO_POR_STATUS: Record<number, string> = {
  400: 'VALIDACAO', 401: 'NAO_AUTENTICADO', 403: 'SEM_PERMISSAO', 404: 'NAO_ENCONTRADO', 405: 'METODO_NAO_PERMITIDO', 409: 'CONFLITO', 413: 'CORPO_GRANDE', 415: 'TIPO_INVALIDO', 422: 'NAO_PROCESSAVEL', 429: 'LIMITE_EXCEDIDO',
};

export async function rotasApiV1(app: FastifyInstance) {
  await app.register(async (r) => {
    // ---- limite por token (leitura 120/min, escrita 30/min); o limite é do token, não do IP.
    r.addHook('onRoute', (rota) => {
      const escreve = ['POST', 'PUT', 'PATCH', 'DELETE'].includes(String(rota.method));
      rota.config = {
        ...(rota.config as object),
        rateLimit: {
          max: escreve ? 30 : 120, timeWindow: '1 minute',
          keyGenerator: (req: FastifyRequest) => createHash('sha256').update(`${req.headers.authorization ?? req.ip}|${escreve ? 'w' : 'r'}`).digest('hex'),
        },
      } as never;
    });

    // ---- saída: datas com fuso e envelope de sucesso
    r.addHook('preSerialization', async (_req, res, payload) => {
      if (res.statusCode >= 400 || !payload || typeof payload !== 'object' || Array.isArray(payload)) return payload;
      return { sucesso: true, fuso: FUSO, ...comFuso(payload as object) };
    });
    // ---- erros sempre em JSON { sucesso:false, codigo, mensagem, erro }
    r.addHook('onSend', async (_req, res, payload) => {
      if (res.statusCode < 400 || typeof payload !== 'string') return payload;
      let corpo: Record<string, unknown> = {};
      try { corpo = JSON.parse(payload) as Record<string, unknown>; } catch { corpo = {}; }
      const mensagem = String(corpo.mensagem ?? corpo.erro ?? corpo.message ?? 'Erro.');
      const { sucesso: _s, mensagem: _m, erro: _e, message: _x, codigo: cod, statusCode: _sc, error: _er, ...resto } = corpo;
      const codigo = String(cod ?? (corpo.exigeConfirmacao ? 'CONFLITO_AGENDA' : (CODIGO_POR_STATUS[res.statusCode] ?? (res.statusCode >= 500 ? 'ERRO_INTERNO' : 'ERRO'))));
      res.header('content-type', 'application/json; charset=utf-8');
      return JSON.stringify({ sucesso: false, codigo, mensagem, erro: mensagem, ...resto });
    });
    r.setNotFoundHandler((_req, res) => res.code(404).send({ erro: 'Rota inexistente na API v1.', codigo: 'ROTA_INEXISTENTE' }));
    r.setErrorHandler((e, req, res) => {
      if (e instanceof ErroApi) return res.code(e.status).send({ erro: e.message, codigo: e.codigo, ...e.extra });
      if (e instanceof ErroEntrada) return res.code(400).send({ erro: e.message, codigo: 'VALIDACAO' });
      if (e instanceof ErroServico || e instanceof ErroReuniao || e instanceof ErroMedicao || e instanceof ErroOrcamento || e instanceof ErroIntegracao) {
        const extra = 'extra' in e ? (e as { extra?: Record<string, unknown> }).extra : undefined;
        return res.code(e.status).send({ erro: e.message, ...(extra ?? {}) });
      }
      const status = (e as { statusCode?: number }).statusCode;
      if (status && status < 500) return res.code(status).send({ erro: status === 429 ? 'Muitas requisições. Aguarde um minuto.' : (e as Error).message });
      // Qualquer outra falha (inclusive de banco): nunca devolve o texto bruto.
      req.log.error(e);
      return res.code(500).send({ erro: 'Erro interno. Tente de novo; se repetir, avise o suporte.', codigo: 'ERRO_INTERNO' });
    });

    const u = (req: FastifyRequest) => req.usuario!;
    const ler = <T extends z.ZodType>(esquema: T, valor: unknown): z.infer<T> => {
      const p = esquema.safeParse(valor);
      if (!p.success) throw new ErroApi(mensagemErro(p.error), 400, 'VALIDACAO');
      return p.data;
    };
    const idDe = (req: FastifyRequest, naoAchou: string) => {
      const id = (req.params as { id: string }).id;
      if (!uuid.safeParse(id).success) throw new ErroApi(naoAchou, 404, 'NAO_ENCONTRADO');
      return id;
    };
    const semAuditoria = (req: FastifyRequest) => { req.auditoria = undefined; };

    /**
     * Idempotency-Key (opcional, recomendada nas criações): mesma chave + mesmo corpo = devolve o que já foi criado, sem duplicar.
     */
    async function criando<T extends object>(req: FastifyRequest, res: FastifyReply, corpo: unknown, criar: () => Promise<{ status: number; corpo: T }>) {
      const chave = String(req.headers['idempotency-key'] ?? '').trim();
      if (!chave) { const x = await criar(); return res.code(x.status).send(x.corpo); }
      if (!/^[\w.:-]{8,120}$/.test(chave)) throw new ErroApi('Idempotency-Key inválida (8 a 120 caracteres: letras, números, ponto, traço, dois-pontos).', 400, 'VALIDACAO');
      const rota = `${req.method} ${req.routeOptions.url}`;
      const reserva = await reservar(app.db, u(req).id, chave, rota, corpo);
      if (reserva.tipo === 'chave_reutilizada') throw new ErroApi('Esta Idempotency-Key já foi usada com outro pedido.', 422, 'CHAVE_REUTILIZADA');
      if (reserva.tipo === 'em_andamento') throw new ErroApi('Um pedido com esta Idempotency-Key ainda está sendo processado. Aguarde e repita.', 409, 'EM_ANDAMENTO');
      if (reserva.tipo === 'repetida') {
        semAuditoria(req);
        return res.code(200).header('idempotent-replayed', 'true').send({ ...(reserva.resposta as object), idempotenteRepetido: true });
      }
      try {
        const x = await criar();
        await concluirReserva(app.db, u(req).id, chave, x.status, x.corpo);
        return res.code(x.status).send(x.corpo);
      } catch (e) {
        await liberarReserva(app.db, u(req).id, chave);
        throw e;
      }
    }

    /** Conflito de horário/intervalo de 2h30: devolve 409 CONFLITO_AGENDA, a menos que venha confirmarConflito:true. */
    async function conferirAgenda(req: FastifyRequest, responsavelId: string, inicio: string, duracao: string | null, ignorar: Parameters<typeof avisosDeIntervalo>[5], confirmar: boolean) {
      const avisos = await avisosDeIntervalo(app.db, u(req).lojaId, responsavelId, inicio, Number(duracao ?? 1) || 1, ignorar);
      if (avisos.length && !confirmar) {
        throw new ErroApi(`${avisos.join(' ')} Envie confirmarConflito:true para salvar mesmo assim.`, 409, 'CONFLITO_AGENDA', { conflitos: avisos, exigeConfirmacao: true });
      }
      return avisos;
    }

    // ================================================================ utilitário
    r.get('/api/v1/ping', { preHandler: exigir() }, async (req) => ({
      usuario: { id: u(req).id, nome: u(req).nome, perfil: u(req).perfil }, https: ehHttps(req), agora: paraSP(new Date()),
      versaoSistema: MANUAL_COMPLEMENTO_REFERE_SE,
      permissoes: {
        terceirizados: pode(u(req), 'terceirizados.gerenciar'), agenda: pode(u(req), 'medicoes.proprias'), clientes: pode(u(req), 'clientes.ver'),
        orcamentos: pode(u(req), 'orcamentos.proprios'), pedidos: pode(u(req), 'pedidos.proprios'), financeiro: pode(u(req), 'financeiro.gerenciar'),
        chat: pode(u(req), 'chat.usar'), social: pode(u(req), 'social.ver'), socialEditar: pode(u(req), 'social.editar'),
        podeVerCustos: pode(u(req), 'custos.ver'),
      },
    }));

    /** Documento vigente da API (Markdown), o mesmo do repositório (docs/api-gabrielly.md), para a agente se orientar sozinha. */
    r.get('/api/v1/docs', { preHandler: exigir() }, async (req, res) => {
      semAuditoria(req);
      const texto = await lerDocumentoApi();
      return res.header('content-type', 'text/markdown; charset=utf-8').send(texto);
    });

    // ================================================================ serviços terceirizados
    const terc = { preHandler: exigir('terceirizados.gerenciar') };
    // O relatório (rota fixa) precisa vir antes de GET /terceirizados/:id.
    registrarRelatorioTerceirizados({ app, r, ErroApi, ler, u, criando });

    r.get('/api/v1/terceirizados', terc, async (req) => {
      const q = ler(z.object({
        de: dataTxt.optional(), ate: dataTxt.optional(),
        situacao: z.enum(['AGENDADO', 'CONCLUIDO', 'CANCELADO']).optional(), status: z.enum(['A_RECEBER', 'RECEBIDO']).optional(),
        cliente: z.string().trim().min(2).max(120).optional(),
      }), req.query);
      const de = q.de ?? hojeLoja();
      const ate = q.ate ?? somarDiasUteis(de, 30);
      if (ate < de) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
      const servicos = await listarServicos(app.db, u(req).lojaId, { de, ate, ...q });
      return { periodo: { de, ate }, total: servicos.length, servicos };
    });

    /** Tabela de itens e valores (Produto | Valor da unidade), só leitura: a agente usa o valor certo sem chutar. */
    r.get('/api/v1/terceirizados/tabela-itens', terc, async (req) => {
      const { rows } = await app.db.execute(sql`SELECT id, produto, valor_unidade::text AS "valorUnidade" FROM tabela_instalacao_terceirizada
        WHERE loja_id = ${u(req).lojaId} ORDER BY lower(produto)`);
      return { itens: rows };
    });

    r.get('/api/v1/terceirizados/:id', terc, async (req) => {
      const s = await lerServico(app.db, u(req).lojaId, idDe(req, 'Serviço não encontrado.'));
      if (!s) throw new ErroApi('Serviço não encontrado.', 404, 'NAO_ENCONTRADO');
      return { servico: s };
    });

    r.post('/api/v1/terceirizados', terc, async (req, res) => {
      const corpo = ler(corpoServico, req.body);
      return criando(req, res, req.body, async () => ({ status: 201, corpo: { servico: await criarServico(app.db, u(req), corpo) } }));
    });

    /** Edição parcial: manda só o que muda (ex.: dataServico). O resto vem do registro atual; passa pelas mesmas validações da tela. */
    r.patch<{ Params: { id: string } }>('/api/v1/terceirizados/:id', terc, async (req) => {
      const id = idDe(req, 'Serviço não encontrado.');
      const atual = await lerServico(app.db, u(req).lojaId, id);
      if (!atual) throw new ErroApi('Serviço não encontrado.', 404, 'NAO_ENCONTRADO');
      const parcial = ler(z.record(z.string(), z.unknown()), req.body ?? {});
      const extras = ((atual.extras as EntradaServico['extras']) ?? []);
      const principal = Math.round(Number(atual.totalReceber) * 100 - extras.reduce((a, e) => a + Math.round(Number(e.valor) * 100), 0)) / 100;
      const base: Partial<EntradaServico> & Record<string, unknown> = {
        dataServico: atual.dataServico as string, cliente: atual.cliente as string, endereco: atual.endereco as string, numero: atual.numero as string,
        produto: atual.produto as string, quantidade: atual.quantidade as number, totalReceber: principal, extras,
        horaInicio: atual.horaInicio as string | null, duracaoHoras: atual.duracaoHoras as number | null, periodo: atual.periodo as EntradaServico['periodo'],
        responsavelId: atual.responsavelId as string | null, observacoes: atual.observacoes as string | null,
      };
      // Trocar o horário limpa o período (e vice-versa) quando só um dos dois é enviado, como na tela.
      if ('horaInicio' in parcial && !('periodo' in parcial) && parcial.horaInicio) base.periodo = null;
      if ('periodo' in parcial && !('horaInicio' in parcial) && parcial.periodo) { base.horaInicio = null; base.duracaoHoras = null; }
      const corpo = ler(corpoServico, { ...base, ...parcial, confirmarConflito: parcial.confirmarConflito === true });
      return { servico: await editarServico(app.db, u(req), id, corpo) };
    });

    r.post<{ Params: { id: string } }>('/api/v1/terceirizados/:id/cancelar', terc, async (req) => {
      const id = idDe(req, 'Serviço não encontrado.');
      return { servico: await cancelarServico(app.db, u(req), id, ler(motivo, req.body).motivo) };
    });
    r.post<{ Params: { id: string } }>('/api/v1/terceirizados/:id/concluir', terc, async (req) => ({ servico: await concluirServico(app.db, u(req), idDe(req, 'Serviço não encontrado.')) }));

    // ================================================================ agenda
    const agenda = { preHandler: exigir('medicoes.proprias') };

    r.get('/api/v1/agenda', agenda, async (req) => {
      const q = ler(z.object({ de: dataTxt.optional(), ate: dataTxt.optional(), responsavel: uuid.optional() }), req.query);
      const de = q.de ?? hojeLoja();
      const ate = q.ate ?? de;
      if (ate < de) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
      const filtro = { de, ate, responsavelId: q.responsavel ?? null };
      const base = await listarAgenda(app.db, u(req), filtro);
      return {
        periodo: { de, ate }, ...base,
        reunioes: await listarReunioes(app.db, u(req), filtro), terceirizados: await listarTerceirizadosAgenda(app.db, u(req), filtro),
      };
    });

    // ---- visita = medição
    const visita = (m: Awaited<ReturnType<typeof montarMedicao>>) => ({
      id: m.id, numero: m.numero, status: m.status, statusNome: m.statusNome, inicio: m.dataAgendada, duracaoHoras: m.duracaoHoras,
      responsavelId: m.responsavelId, responsavelNome: m.responsavelNome, clienteId: m.clienteId, clienteNome: m.clienteNome, clienteTelefone: m.clienteTelefone,
      endereco: m.endereco, observacoes: m.observacoes, orcamentoCodigo: m.orcamentoCodigo, motivoCancelamento: m.motivoCancelamento,
    });
    const corpoVisita = z.object({
      id: uuid.nullish(), clienteId: uuid, orcamentoId: uuid.nullish(), inicio: dataHoraSP, duracaoHoras: horas, responsavelId: uuid.nullish(),
      observacoes: textoOpcional(1000), confirmarConflito: z.boolean().default(false),
    });

    r.get<{ Params: { id: string } }>('/api/v1/visitas/:id', agenda, async (req) => ({ visita: visita(await montarMedicao(app.db, u(req), idDe(req, 'Visita não encontrada.'))) }));

    r.post('/api/v1/visitas', agenda, async (req, res) => {
      const c = ler(corpoVisita, req.body);
      return criando(req, res, req.body, async () => {
        const resp = c.responsavelId && pode(u(req), 'medicoes.todas') ? c.responsavelId : u(req).id;
        await conferirAgenda(req, resp, c.inicio, c.duracaoHoras, null, c.confirmarConflito);
        const x = await agendarMedicao(app.db, u(req), { id: c.id, clienteId: c.clienteId, orcamentoId: c.orcamentoId, dataAgendada: c.inicio, duracaoHoras: c.duracaoHoras, responsavelId: c.responsavelId, observacoes: c.observacoes });
        return { status: x.repetido ? 200 : 201, corpo: { visita: visita(await montarMedicao(app.db, u(req), x.id)), avisos: x.avisos } };
      });
    });

    r.patch<{ Params: { id: string } }>('/api/v1/visitas/:id', agenda, async (req) => {
      const id = idDe(req, 'Visita não encontrada.');
      const atual = await montarMedicao(app.db, u(req), id);
      const p = ler(z.object({ inicio: dataHoraSP.optional(), duracaoHoras: horas.optional(), responsavelId: uuid.nullish(), observacoes: textoOpcional(1000).optional(), confirmarConflito: z.boolean().default(false) }), req.body ?? {});
      const inicio = p.inicio ?? paraSP(atual.dataAgendada);
      const duracao = 'duracaoHoras' in (req.body as object ?? {}) ? p.duracaoHoras ?? null : atual.duracaoHoras;
      const resp = p.responsavelId && pode(u(req), 'medicoes.todas') ? p.responsavelId : (atual.responsavelId ?? u(req).id);
      await conferirAgenda(req, resp, inicio, duracao, { tipo: 'MEDICAO', id }, p.confirmarConflito);
      const x = await remarcarMedicao(app.db, u(req), id, { dataAgendada: inicio, duracaoHoras: duracao, responsavelId: p.responsavelId ?? atual.responsavelId, observacoes: p.observacoes === undefined ? atual.observacoes : p.observacoes });
      return { visita: visita(await montarMedicao(app.db, u(req), id)), avisos: x.avisos };
    });

    r.post<{ Params: { id: string } }>('/api/v1/visitas/:id/cancelar', agenda, async (req) => {
      const id = idDe(req, 'Visita não encontrada.');
      await cancelarMedicao(app.db, u(req), id, ler(motivo, req.body).motivo);
      return { visita: visita(await montarMedicao(app.db, u(req), id)) };
    });

    // ---- reunião, ligação e compromisso pessoal
    const corpoComp = z.object({
      tipo: z.enum(['REUNIAO', 'LIGACAO', 'PESSOAL']).default('REUNIAO'),
      titulo: z.string().trim().min(2, 'Informe o assunto.').max(120), inicio: dataHoraSP, duracaoHoras: horas,
      local: textoOpcional(200), observacoes: textoOpcional(1000), clienteId: uuid.nullish().transform((v) => v ?? null), responsavelId: uuid.nullish(),
      confirmarConflito: z.boolean().default(false),
    });
    const paraEntrada = (c: z.infer<typeof corpoComp>): EntradaReuniao => ({
      titulo: c.titulo, tipo: c.tipo, dataInicio: c.inicio, duracaoHoras: c.duracaoHoras, local: c.local, observacoes: c.observacoes, clienteId: c.clienteId, responsavelId: c.responsavelId,
    });
    const compromisso = (x: Awaited<ReturnType<typeof lerReuniao>>) => ({
      id: x.id, tipo: x.tipo, titulo: x.titulo, status: x.status, inicio: x.dataInicio, duracaoHoras: x.duracaoHoras, local: x.local, observacoes: x.observacoes,
      clienteId: x.clienteId, clienteNome: x.clienteNome, responsavelId: x.responsavelId, responsavelNome: x.responsavelNome, motivoCancelamento: x.motivoCancelamento,
    });

    r.get<{ Params: { id: string } }>('/api/v1/compromissos/:id', agenda, async (req) => ({ compromisso: compromisso(await lerReuniao(app.db, u(req), idDe(req, 'Compromisso não encontrado.'))) }));

    r.post('/api/v1/compromissos', agenda, async (req, res) => {
      const c = ler(corpoComp, req.body);
      return criando(req, res, req.body, async () => {
        const resp = c.responsavelId && pode(u(req), 'medicoes.todas') ? c.responsavelId : u(req).id;
        await conferirAgenda(req, resp, c.inicio, c.duracaoHoras, null, c.confirmarConflito);
        const x = await marcarReuniao(app.db, u(req), paraEntrada(c));
        return { status: 201, corpo: { compromisso: compromisso(await lerReuniao(app.db, u(req), x.id)), avisos: x.avisos } };
      });
    });

    r.patch<{ Params: { id: string } }>('/api/v1/compromissos/:id', agenda, async (req) => {
      const id = idDe(req, 'Compromisso não encontrado.');
      const atual = await lerReuniao(app.db, u(req), id);
      const bruto = (req.body ?? {}) as Record<string, unknown>;
      const mesclado = {
        tipo: atual.tipo, titulo: atual.titulo, inicio: paraSP(atual.dataInicio), duracaoHoras: atual.duracaoHoras, local: atual.local, observacoes: atual.observacoes,
        clienteId: atual.clienteId, responsavelId: atual.responsavelId, ...bruto,
      };
      const c = ler(corpoComp, mesclado);
      const resp = c.responsavelId && pode(u(req), 'medicoes.todas') ? c.responsavelId : atual.responsavelId;
      await conferirAgenda(req, resp, c.inicio, c.duracaoHoras, { tipo: 'REUNIAO', id }, c.confirmarConflito);
      const x = await editarReuniao(app.db, u(req), id, paraEntrada(c));
      return { compromisso: compromisso(await lerReuniao(app.db, u(req), id)), avisos: x.avisos };
    });

    r.post<{ Params: { id: string } }>('/api/v1/compromissos/:id/cancelar', agenda, async (req) => {
      const id = idDe(req, 'Compromisso não encontrado.');
      await cancelarReuniao(app.db, u(req), id, ler(motivo, req.body).motivo);
      return { compromisso: compromisso(await lerReuniao(app.db, u(req), id)) };
    });
    r.post<{ Params: { id: string } }>('/api/v1/compromissos/:id/concluir', agenda, async (req) => {
      const id = idDe(req, 'Compromisso não encontrado.');
      await concluirReuniao(app.db, u(req), id);
      return { compromisso: compromisso(await lerReuniao(app.db, u(req), id)) };
    });

    // ================================================================ Fase 2: orçamentos (rascunho), pedidos e Financeiro (leitura), chat
    registrarFase2({ app, r, ErroApi, ler, u, criando });
    registrarClientes({ app, r, ErroApi, ler, u, criando });
    registrarAgendaInteligente({ app, r, ErroApi, ler, u, criando });
    registrarFinanceiro2({ app, r, ErroApi, ler, u, criando });
    registrarAvisos({ app, r, ErroApi, ler, u, criando });
    registrarSocial({ app, r, ErroApi, ler, u, criando });
    registrarPedidos2({ app, r, ErroApi, ler, u, criando });
    registrarEstoque({ app, r, ErroApi, ler, u, criando });
    registrarLinksSite({ app, r, ErroApi, ler, u, criando });
    registrarModelosRoboApi({ app, r, ErroApi, ler, u });

    // ================================================================ clientes (só leitura)
    const cli = { preHandler: exigir('clientes.ver') };
    const escopoCliente = (req: FastifyRequest) => sql`c.loja_id = ${u(req).lojaId} AND (${pode(u(req), 'clientes.todos')}::boolean OR c.vendedor_responsavel_id = ${u(req).id})`;
    const COLS_CLIENTE = sql`c.id, c.nome_completo AS nome, c.tipo_pessoa AS "tipoPessoa", c.telefone_whatsapp AS telefone, c.telefone_secundario AS "telefoneSecundario",
      c.email, c.cep, c.logradouro, c.numero, c.complemento, c.bairro, c.cidade, c.uf, c.tipo_imovel AS "tipoImovel",
      c.obs_acesso_instalacao AS "obsAcesso", c.observacoes, c.ativo, c.vendedor_responsavel_id AS "vendedorId", v.nome AS "vendedorNome",
      c.ultima_compra_em AS "ultimaCompraEm", c.ultima_instalacao_em AS "ultimaInstalacaoEm"`;

    r.get('/api/v1/clientes', cli, async (req) => {
      const q = ler(z.object({ busca: z.string().trim().min(2, 'Digite ao menos 2 letras ou 4 números.').max(120), limite: z.coerce.number().int().min(1).max(50).default(20) }), req.query);
      const digitos = soDigitos(q.busca);
      const like = termoLike(q.busca);
      const ou = [sql`c.nome_busca LIKE f_busca(${like})`];
      if (q.busca.length >= 3) ou.push(sql`c.nome_busca % f_busca(${q.busca})`);
      if (digitos.length >= 4) {
        ou.push(sql`regexp_replace(c.telefone_whatsapp, '\\D', '', 'g') LIKE ${'%' + digitos + '%'}`);
        ou.push(sql`regexp_replace(COALESCE(c.telefone_secundario, ''), '\\D', '', 'g') LIKE ${'%' + digitos + '%'}`);
      }
      const { rows } = await app.db.execute(sql`SELECT ${COLS_CLIENTE} FROM clientes c LEFT JOIN usuarios v ON v.id = c.vendedor_responsavel_id
        WHERE ${escopoCliente(req)} AND (${sql.join(ou, sql` OR `)})
        ORDER BY c.ativo DESC, similarity(c.nome_busca, f_busca(${q.busca})) DESC, c.nome_busca LIMIT ${q.limite}`);
      return { total: rows.length, clientes: rows };
    });

    r.get<{ Params: { id: string } }>('/api/v1/clientes/:id', cli, async (req) => {
      const id = idDe(req, 'Cliente não encontrado.');
      const { rows } = await app.db.execute(sql`SELECT ${COLS_CLIENTE} FROM clientes c LEFT JOIN usuarios v ON v.id = c.vendedor_responsavel_id WHERE c.id = ${id} AND ${escopoCliente(req)}`);
      if (!rows[0]) throw new ErroApi('Cliente não encontrado.', 404, 'NAO_ENCONTRADO');
      return { cliente: rows[0] };
    });
  });
}
