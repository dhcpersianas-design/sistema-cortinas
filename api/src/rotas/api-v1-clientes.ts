import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { pode } from '../auth/permissoes.js';
import type { Banco } from '../db/conexao.js';
import { normalizarTelefone, soDigitos, normalizarDocumento } from '../cadastros/validacao.js';
import { corpoCriar, corpoEditar, criarCliente, editarCliente, buscarCliente } from '../clientes/servico.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly, item 3: clientes completos. Criar e editar passam pelo MESMO serviço da tela (clientes/servico.ts):
 * mesma validação, mesmo escopo por vendedor, WhatsApp/CPF únicos e trava de edição concorrente.
 * O endereço do cliente é o cadastro estruturado (cep, logradouro, número, complemento, bairro, cidade, uf) e se edita por PATCH.
 */
export function registrarClientes(x: DepsFase2) {
  const { app, r, ErroApi, ler, u, criando } = x;
  const db = app.db as unknown as Banco;
  const uuid = z.uuid();
  const cli = { preHandler: exigir('clientes.ver') };
  const editar = { preHandler: exigir('clientes.editar') };

  /** Duplicado por telefone (WhatsApp ou secundário) e/ou CPF/CNPJ, antes de criar. Cliente de outro vendedor: só diz que existe. */
  r.get('/api/v1/clientes/duplicado', cli, async (req) => {
    const q = ler(z.object({ telefone: z.string().trim().min(4).max(30).optional(), documento: z.string().trim().min(6).max(30).optional() })
      .refine((v) => v.telefone || v.documento, 'Informe telefone ou documento.'), req.query);
    const usr = u(req);
    const conds = [];
    if (q.telefone) {
      const n = normalizarTelefone(q.telefone);
      const d = soDigitos(n ?? q.telefone);
      if (d.length < 8) throw new ErroApi('Telefone inválido. Use DDD + número.', 400, 'VALIDACAO');
      const fim = d.slice(-8); // compara pelos 8 últimos dígitos: tolera 55, 0 e o nono dígito
      conds.push(sql`right(regexp_replace(c.telefone_whatsapp, '\\D', '', 'g'), 8) = ${fim}`);
      conds.push(sql`right(regexp_replace(COALESCE(c.telefone_secundario, ''), '\\D', '', 'g'), 8) = ${fim}`);
    }
    if (q.documento) {
      const doc = normalizarDocumento(q.documento);
      if (!doc) throw new ErroApi('CPF/CNPJ inválido (confira os dígitos).', 400, 'VALIDACAO');
      conds.push(sql`c.cpf_cnpj = ${doc.digitos}`);
    }
    const { rows } = await db.execute(sql`SELECT c.id, c.nome_completo AS nome, c.telefone_whatsapp AS telefone, c.ativo,
        (${pode(usr, 'clientes.todos')}::boolean OR c.vendedor_responsavel_id = ${usr.id}) AS visivel
      FROM clientes c WHERE c.loja_id = ${usr.lojaId} AND (${sql.join(conds, sql` OR `)}) ORDER BY c.ativo DESC, c.nome_completo LIMIT 10`);
    const lista = (rows as { id: string; nome: string; telefone: string; ativo: boolean; visivel: boolean }[]);
    return {
      existe: lista.length > 0,
      clientes: lista.filter((c) => c.visivel).map(({ visivel: _v, ...c }) => c),
      outrosVendedores: lista.filter((c) => !c.visivel).length,
    };
  });

  /** Cria cliente (corpo da tela: nomeCompleto, documento, telefoneWhatsapp, endereço...). `id` opcional (UUID seu): repetir não duplica. */
  r.post('/api/v1/clientes', editar, async (req, res) => {
    const corpo = ler(corpoCriar, req.body);
    return criando(req, res, req.body, async () => {
      const x2 = await criarCliente(db, u(req), corpo);
      if (x2.status >= 400) throw new ErroApi(String(x2.corpo.erro), x2.status, x2.status === 409 ? 'CLIENTE_DUPLICADO' : 'VALIDACAO', x2.corpo);
      return { status: x2.status, corpo: x2.corpo };
    });
  });

  /** Edição parcial (só o que mudar). Transferir ou inativar segue só com o Presidente, como na tela. */
  r.patch<{ Params: { id: string } }>('/api/v1/clientes/:id', editar, async (req) => {
    const id = req.params.id;
    if (!uuid.safeParse(id).success) throw new ErroApi('Cliente não encontrado.', 404, 'NAO_ENCONTRADO');
    const corpo = ler(corpoEditar, req.body);
    const x2 = await editarCliente(db, u(req), id, corpo);
    if (x2.status >= 400) {
      const codigo = x2.status === 404 ? 'NAO_ENCONTRADO' : x2.status === 403 ? 'SEM_PERMISSAO' : x2.status === 409 ? (x2.corpo.conflito ? 'CONFLITO' : 'CLIENTE_DUPLICADO') : 'VALIDACAO';
      throw new ErroApi(String(x2.corpo.erro), x2.status, codigo, x2.corpo);
    }
    return x2.corpo;
  });

  /** Histórico em leitura: orçamentos, pedidos, instalações, visitas, reuniões e a última interação. */
  r.get<{ Params: { id: string } }>('/api/v1/clientes/:id/historico', cli, async (req) => {
    const usr = u(req);
    const id = req.params.id;
    const cliente = uuid.safeParse(id).success ? await buscarCliente(db, usr, id) : null;
    if (!cliente) throw new ErroApi('Cliente não encontrado.', 404, 'NAO_ENCONTRADO');
    const q = async <T>(c: ReturnType<typeof sql>) => (await db.execute(c)).rows as T[];
    const orcamentos = pode(usr, 'orcamentos.proprios') ? await q<Record<string, unknown>>(sql`
      SELECT o.id, o.codigo_sequencial AS codigo, o.versao, o.status, o.titulo, o.valor_total_venda AS "valorTotal", o.data_criacao AS "criadoEm", o.atualizado_em AS "atualizadoEm"
        FROM orcamentos o WHERE o.cliente_id = ${id} AND o.loja_id = ${usr.lojaId}
         AND (${pode(usr, 'orcamentos.todos')}::boolean OR o.vendedor_id = ${usr.id}) ORDER BY o.data_criacao DESC LIMIT 50`) : [];
    const pedidos = pode(usr, 'pedidos.proprios') ? await q<Record<string, unknown>>(sql`
      SELECT p.id, p.numero_pedido AS numero, p.status_operacional AS status, p.valor_total_final AS "valorTotal", p.data_compra AS "dataCompra",
             p.data_previsao_entrega AS "previsaoEntrega", p.data_instalacao_agendada AS "instalacaoAgendada", p.data_instalacao_realizada AS "instalacaoRealizada", p.atualizado_em AS "atualizadoEm"
        FROM pedidos p WHERE p.cliente_id = ${id} AND p.loja_id = ${usr.lojaId}
         AND (${pode(usr, 'pedidos.todos')}::boolean OR p.vendedor_id = ${usr.id}) ORDER BY p.data_compra DESC LIMIT 50`) : [];
    const visitas = await q<Record<string, unknown>>(sql`SELECT m.id, m.numero, m.status, m.data_agendada AS "inicio" FROM medicoes m
      WHERE m.cliente_id = ${id} AND m.loja_id = ${usr.lojaId} ORDER BY m.data_agendada DESC LIMIT 50`);
    const reunioes = await q<Record<string, unknown>>(sql`SELECT r.id, r.tipo, r.titulo, r.status, r.data_inicio AS "inicio" FROM reunioes r
      WHERE r.cliente_id = ${id} AND r.loja_id = ${usr.lojaId} ORDER BY r.data_inicio DESC LIMIT 50`);
    const instalacoes = pedidos.filter((p) => p.instalacaoAgendada || p.instalacaoRealizada)
      .map((p) => ({ pedidoId: p.id, pedido: p.numero, agendada: p.instalacaoAgendada, realizada: p.instalacaoRealizada }));
    // Última interação = o fato mais recente que já aconteceu (orçamento mexido, pedido, visita ou reunião realizada), nunca um compromisso futuro.
    const agora = Date.now();
    const datas: number[] = [];
    const add = (v: unknown) => { const t = v ? new Date(v as string).getTime() : NaN; if (!Number.isNaN(t) && t <= agora) datas.push(t); };
    orcamentos.forEach((o) => add(o.atualizadoEm)); pedidos.forEach((p) => add(p.atualizadoEm));
    visitas.filter((v) => v.status !== 'CANCELADA' && v.status !== 'CANCELADO').forEach((v) => add(v.inicio));
    reunioes.filter((v) => v.status !== 'CANCELADA' && v.status !== 'CANCELADO').forEach((v) => add(v.inicio));
    const ultimaInteracao = datas.length ? new Date(Math.max(...datas)).toISOString() : null;
    return {
      cliente: { id: cliente.id, nome: cliente.nomeCompleto }, ultimaInteracao,
      orcamentos, pedidos, instalacoes, visitas, reunioes,
    };
  });
}
