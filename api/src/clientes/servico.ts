import { and, eq, sql, type SQL } from 'drizzle-orm';
import { z } from 'zod';
import { clientes, usuarios } from '../db/schema.js';
import type { Banco } from '../db/conexao.js';
import { pode } from '../auth/permissoes.js';
import { documentoOpcional, emailOpcional, endereco, telefoneObrigatorio, telefoneOpcional, textoOpcional } from '../cadastros/campos.js';
import { formatarDocumento, formatarTelefone, linkWhatsapp } from '../cadastros/validacao.js';

/**
 * Criar e editar cliente: UMA implementação, usada pela tela (rotas/clientes.ts) e pela API da Gabrielly (rotas/api-v1-clientes.ts).
 * Mesmas validações, mesmo escopo por vendedor, mesma regra de WhatsApp/CPF únicos e mesma trava de edição concorrente.
 */
type Usuario = Parameters<typeof pode>[0] & { id: string; lojaId: string };

export const camposCliente = {
  nomeCompleto: z.string().trim().min(2, 'Informe o nome completo').max(150),
  documento: documentoOpcional,
  telefoneWhatsapp: telefoneObrigatorio,
  telefoneSecundario: telefoneOpcional,
  email: emailOpcional,
  origemLead: textoOpcional(60),
  ...endereco,
  tipoImovel: textoOpcional(30),
  obsAcessoInstalacao: textoOpcional(2000),
  observacoes: textoOpcional(4000),
};

export const corpoCriar = z.object({
  id: z.uuid().optional(),
  ...camposCliente,
  vendedorResponsavelId: z.uuid().optional(),
});

export const corpoEditar = z.object({
  ...camposCliente,
  vendedorResponsavelId: z.uuid(),
  ativo: z.boolean(),
}).partial().extend({
  /** `atualizadoEm` que o aparelho tinha: se o cadastro mudou depois, devolve 409 em vez de sobrescrever. */
  atualizadoEmBase: z.iso.datetime({ offset: true }).optional(),
});

export const colunas = {
  cliente: clientes,
  vendedorNome: usuarios.nome,
};

export function publico(l: { cliente: typeof clientes.$inferSelect; vendedorNome: string | null }) {
  const { nomeBusca: _b, lojaId: _l, cpfCnpj, ...c } = l.cliente;
  return {
    ...c,
    cpfCnpj,
    cpfCnpjFormatado: formatarDocumento(cpfCnpj),
    telefoneFormatado: formatarTelefone(c.telefoneWhatsapp),
    whatsappLink: linkWhatsapp(c.telefoneWhatsapp),
    vendedorResponsavelNome: l.vendedorNome,
  };
}
export type ClientePublico = ReturnType<typeof publico>;


/** Restrição de escopo: VENDEDOR só enxerga os próprios clientes. */
export function escopoDeClientes(u: Usuario): SQL {
  const daLoja = eq(clientes.lojaId, u.lojaId);
  return pode(u, 'clientes.todos') ? daLoja : and(daLoja, eq(clientes.vendedorResponsavelId, u.id))!;
}

export async function buscarCliente(db: Banco, u: Usuario, id: string) {
  const [l] = await db.select(colunas).from(clientes)
    .leftJoin(usuarios, eq(usuarios.id, clientes.vendedorResponsavelId))
    .where(and(eq(clientes.id, id), escopoDeClientes(u)));
  return l ? publico(l) : null;
}

async function vendedorValido(db: Banco, lojaId: string, id: string) {
  const [v] = await db.select({ id: usuarios.id }).from(usuarios)
    .where(and(eq(usuarios.id, id), eq(usuarios.lojaId, lojaId), eq(usuarios.ativo, true)));
  return Boolean(v);
}

/**
 * CPF/CNPJ e WhatsApp são únicos (decisão do Gabriel: um cadastro por pessoa).
 * Se o outro cliente é de outro vendedor, a mensagem não expõe os dados dele.
 */
export async function clienteEmUso(db: Banco, u: Usuario, d: { cpfCnpj?: string | null; telefoneWhatsapp?: string }, ignorarId?: string) {
  const checagens = [
    { coluna: clientes.cpfCnpj, valor: d.cpfCnpj, rotulo: 'CPF/CNPJ' },
    { coluna: clientes.telefoneWhatsapp, valor: d.telefoneWhatsapp, rotulo: 'WhatsApp' },
  ];
  for (const c of checagens) {
    if (!c.valor) continue;
    const [outro] = await db.select({ id: clientes.id, vendedor: clientes.vendedorResponsavelId, nome: clientes.nomeCompleto, ativo: clientes.ativo }).from(clientes)
      .where(and(eq(clientes.lojaId, u.lojaId), eq(c.coluna, c.valor), ignorarId ? sql`${clientes.id} <> ${ignorarId}` : undefined));
    if (!outro) continue;
    const visivel = pode(u, 'clientes.todos') || outro.vendedor === u.id;
    return visivel
      ? { erro: `Já existe cliente com este ${c.rotulo}: ${outro.nome}${outro.ativo ? '' : ' (cadastro INATIVO — procure pelo nome e reative-o)'}.`, clienteId: outro.id }
      : { erro: `Este ${c.rotulo} já está cadastrado para outro vendedor. Peça ao administrador para transferir o cliente para você.` };
  }
  return null;
}

export interface Resultado { status: number; corpo: Record<string, unknown> }

export async function criarCliente(db: Banco, u: Usuario, entrada: z.infer<typeof corpoCriar>): Promise<Resultado> {
  const { id, documento, vendedorResponsavelId, ...dados } = entrada;

  // Reenvio do app offline (mesmo UUID): devolve o que já foi gravado.
  if (id) {
    const [existe] = await db.select({ id: clientes.id }).from(clientes).where(eq(clientes.id, id));
    if (existe) {
      const meu = await buscarCliente(db, u, id);
      if (!meu) return { status: 409, corpo: { erro: 'Identificador já usado.' } };
      return { status: 200, corpo: { cliente: meu, jaExistia: true, avisos: [] } };
    }
  }

  let responsavel = u.id;
  if (vendedorResponsavelId && vendedorResponsavelId !== u.id) {
    if (!pode(u, 'clientes.transferir')) return { status: 403, corpo: { erro: 'Só o administrador escolhe outro vendedor responsável.' } };
    if (!(await vendedorValido(db, u.lojaId, vendedorResponsavelId))) return { status: 400, corpo: { erro: 'Vendedor responsável inválido.' } };
    responsavel = vendedorResponsavelId;
  }
  const uso = await clienteEmUso(db, u, { cpfCnpj: documento?.digitos, telefoneWhatsapp: dados.telefoneWhatsapp });
  if (uso) return { status: 409, corpo: uso };
  const [novo] = await db.insert(clientes).values({
    ...(id ? { id } : {}),
    ...dados,
    cpfCnpj: documento?.digitos ?? null,
    tipoPessoa: documento?.tipo ?? 'PF',
    lojaId: u.lojaId,
    vendedorResponsavelId: responsavel,
    criadoPorId: u.id,
    atualizadoEm: sql`date_trunc('milliseconds', NOW())`,
  }).returning({ id: clientes.id });
  const cliente = (await buscarCliente(db, u, novo!.id))!;
  return { status: 201, corpo: { cliente, jaExistia: false, avisos: [] } };
}

export async function editarCliente(db: Banco, u: Usuario, id: string, entrada: z.infer<typeof corpoEditar>): Promise<Resultado> {
  const atual = await buscarCliente(db, u, id);
  if (!atual) return { status: 404, corpo: { erro: 'Cliente não encontrado.' } };

  const { atualizadoEmBase, documento, vendedorResponsavelId, ativo, ...campos } = entrada;
  if ((vendedorResponsavelId !== undefined && vendedorResponsavelId !== atual.vendedorResponsavelId) || ativo !== undefined) {
    if (!pode(u, 'clientes.transferir')) return { status: 403, corpo: { erro: 'Só o administrador transfere ou inativa clientes.' } };
  }
  if (vendedorResponsavelId && !(await vendedorValido(db, u.lojaId, vendedorResponsavelId))) {
    return { status: 400, corpo: { erro: 'Vendedor responsável inválido.' } };
  }
  const mudancas: Partial<typeof clientes.$inferInsert> = { ...campos };
  if (vendedorResponsavelId !== undefined) mudancas.vendedorResponsavelId = vendedorResponsavelId;
  if (ativo !== undefined) mudancas.ativo = ativo;
  const uso = await clienteEmUso(db, u, { cpfCnpj: documento?.digitos, telefoneWhatsapp: campos.telefoneWhatsapp }, atual.id);
  if (uso) return { status: 409, corpo: uso };
  if (documento !== undefined) {
    mudancas.cpfCnpj = documento?.digitos ?? null;
    if (documento) mudancas.tipoPessoa = documento.tipo;
  }
  if (Object.keys(mudancas).length === 0) return { status: 400, corpo: { erro: 'Nada para alterar.' } };

  const condicao = atualizadoEmBase
    ? and(eq(clientes.id, atual.id), sql`date_trunc('milliseconds', ${clientes.atualizadoEm}) = ${atualizadoEmBase}::timestamptz`)
    : eq(clientes.id, atual.id);
  const feitos = await db.update(clientes)
    .set({ ...mudancas, atualizadoEm: sql`date_trunc('milliseconds', NOW())` })
    .where(condicao).returning({ id: clientes.id });
  if (feitos.length === 0) {
    // Editado em outro aparelho depois que este baixou: não sobrescreve.
    return {
      status: 409,
      corpo: { erro: 'Este cliente foi alterado em outro lugar depois que você abriu. Confira os dados atuais e refaça a alteração.', conflito: true, cliente: atual },
    };
  }
  const cliente = await buscarCliente(db, u, atual.id);
  return { status: 200, corpo: { cliente, avisos: [] } };
}

/**
 * Histórico de compras, instalações e orçamentos de VÁRIOS clientes de uma vez (ficha do cliente e pacote offline).
 * Presencial (23/12/2026): só os pedidos DELE e sem forma de pagamento. Orçamentos: todos ou só os do vendedor, como na ficha.
 */
export type HistoricoCliente = {
  pedidos: { pedidoId: string; numeroPedido: string; dataCompra: string; dataInstalacao: string | null; formaPagamento: string | null; valorTotal: string; status: string; produtos: string | null }[];
  instalacoes: { pedidoId: string; numeroPedido: string; dataInstalacao: string; produtos: string | null }[];
  orcamentos: { id: string; codigo: string; versao: number; status: string; dataCriacao: string; valorTotal: string }[];
};
export async function historicoDosClientes(db: Banco, u: Usuario & { perfil: string }, ids: string[]): Promise<Map<string, HistoricoCliente>> {
  const mapa = new Map<string, HistoricoCliente>(ids.map((id) => [id, { pedidos: [], instalacoes: [], orcamentos: [] }]));
  if (ids.length === 0) return mapa;
  const presencial = u.perfil === 'PRESENCIAL';
  const lista = sql.join(ids.map((id) => sql`${id}::uuid`), sql`, `);
  const { rows: pedidos } = await db.execute<HistoricoCliente['pedidos'][number] & { clienteId: string }>(sql`
    SELECT cliente_id AS "clienteId", pedido_id AS "pedidoId", numero_pedido AS "numeroPedido", data_compra AS "dataCompra",
           data_instalacao AS "dataInstalacao", forma_pagamento AS "formaPagamento",
           valor_total_final AS "valorTotal", status_operacional AS "status", produtos_comprados AS "produtos"
      FROM vw_clientes_historico_pesquisa
     WHERE cliente_id IN (${lista}) AND pedido_id IS NOT NULL
       AND (${!presencial}::boolean OR pedido_id IN (SELECT id FROM pedidos WHERE vendedor_id = ${u.id}))
     ORDER BY data_compra DESC`);
  for (const { clienteId, ...p } of pedidos) {
    const h = mapa.get(clienteId);
    if (!h) continue;
    if (presencial) p.formaPagamento = null;
    h.pedidos.push(p);
    if (p.dataInstalacao) h.instalacoes.push({ pedidoId: p.pedidoId, numeroPedido: p.numeroPedido, dataInstalacao: p.dataInstalacao, produtos: p.produtos });
  }
  const veTodos = pode(u, 'orcamentos.todos');
  const { rows: orcamentos } = await db.execute<HistoricoCliente['orcamentos'][number] & { clienteId: string }>(sql`
    SELECT cliente_id AS "clienteId", id, codigo_sequencial AS "codigo", versao, status, data_criacao AS "dataCriacao",
           valor_total_venda AS "valorTotal"
      FROM orcamentos
     WHERE cliente_id IN (${lista}) AND (${veTodos}::boolean OR vendedor_id = ${u.id})
     ORDER BY data_criacao DESC`);
  for (const { clienteId, ...o } of orcamentos) mapa.get(clienteId)?.orcamentos.push(o);
  return mapa;
}
