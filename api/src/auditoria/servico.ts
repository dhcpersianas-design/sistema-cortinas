import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import type { TipoAlvo, TipoAuditoria, TipoSnapshot } from './regras.js';

/** O log de auditoria fica guardado 30 dias (Gabriel, 09/12/2026); depois a rotina apaga sozinha. */
export const AUDITORIA_DIAS = 30;

export interface EntradaAuditoria {
  tipo: TipoAuditoria;
  acao: string;
  alvo?: string | null;
  detalhes?: Record<string, unknown> | null;
  /** Quem fez. Sem usuário logado (ex.: tentativa de login) informe `nome`. */
  usuario?: Pick<UsuarioSessao, 'id' | 'nome' | 'perfil' | 'lojaId'> | null;
  nome?: string;
  lojaId?: string | null;
  ip?: string;
}

const CAMPO_PROIBIDO = /senha|token|cartao|cvv|hash|secret|segredo|e-?mail/i;

/** Deixa só dados simples e seguros: nenhum campo com nome de senha/token/cartão/e-mail e nada muito grande. */
export function limparDetalhes(v: unknown, nivel = 0): unknown {
  if (v === null || typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string') return v.slice(0, 200);
  if (nivel >= 3) return undefined;
  if (Array.isArray(v)) return v.slice(0, 30).map((x) => limparDetalhes(x, nivel + 1)).filter((x) => x !== undefined);
  if (typeof v === 'object') {
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 30)) {
      if (CAMPO_PROIBIDO.test(k)) continue;
      const l = limparDetalhes(x, nivel + 1);
      if (l !== undefined) o[k] = l;
    }
    return o;
  }
  return undefined;
}

/** Grava um registro. Falha aqui nunca derruba a ação do usuário. */
export async function registrar(db: Banco, e: EntradaAuditoria, log?: { error: (m: unknown) => void }): Promise<void> {
  try {
    const det = e.detalhes && Object.keys(e.detalhes).length ? JSON.stringify(limparDetalhes(e.detalhes)) : null;
    await db.execute(sql`
      INSERT INTO auditoria_log (usuario_id, usuario_nome, perfil, loja_id, tipo, acao, alvo, detalhes, ip)
      VALUES (${e.usuario?.id ?? null}, ${(e.usuario?.nome ?? e.nome ?? 'Desconhecido').slice(0, 120)}, ${e.usuario?.perfil ?? null},
        ${e.usuario?.lojaId ?? e.lojaId ?? null}, ${e.tipo}, ${e.acao.slice(0, 120)}, ${e.alvo?.slice(0, 200) ?? null},
        ${det}::jsonb, ${e.ip?.slice(0, 64) ?? null})`);
  } catch (erro) { log?.error(erro); }
}

/** Apaga só o que passou de 30 dias. É a única forma de remover registros (o banco recusa o resto). */
export async function limparAuditoria(db: Banco): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.limpeza_auditoria', 'on', true)`);
    await tx.execute(sql`DELETE FROM auditoria_log WHERE em < NOW() - make_interval(days => ${AUDITORIA_DIAS})`);
  });
}

/** Rotina diária de limpeza (e uma na subida). */
export function agendarLimpezaAuditoria(opts: { db: Banco; log: { info: (m: string) => void; error: (m: unknown) => void } }): void {
  const rodar = () => limparAuditoria(opts.db).catch((e) => opts.log.error(e));
  void rodar();
  setInterval(rodar, 6 * 3_600_000).unref();
}

const CONSULTAS: Record<TipoAlvo, { tabela: string; coluna: string; prefixo: string }> = {
  orcamento: { tabela: 'orcamentos', coluna: 'codigo_sequencial', prefixo: 'Orçamento' },
  pedido: { tabela: 'pedidos', coluna: 'numero_pedido', prefixo: 'Pedido' },
  cliente: { tabela: 'clientes', coluna: 'nome_completo', prefixo: 'Cliente' },
  produto: { tabela: 'produtos', coluna: 'sku', prefixo: 'Produto' },
  usuario: { tabela: 'usuarios', coluna: 'nome', prefixo: 'Usuário' },
  medicao: { tabela: 'medicoes', coluna: 'id::text', prefixo: 'Medição' },
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "Orçamento ORC-0012", "Cliente Maria Souza"... a partir do id. */
export async function nomeDoAlvo(db: Banco, tipo: TipoAlvo, id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  const c = CONSULTAS[tipo];
  try {
    const { rows } = await db.execute(sql.raw(`SELECT ${c.coluna} AS nome FROM ${c.tabela} WHERE id = '${id}'`));
    const nome = (rows[0] as { nome?: string } | undefined)?.nome;
    return nome ? `${c.prefixo} ${tipo === 'medicao' ? nome.slice(0, 8) : nome}` : null;
  } catch { return null; }
}

export interface FiltroLogs { /** Empresa do login (separação de logins, 13/12/2026): o log nunca mistura empresas. */ lojaId?: string; usuarioId?: string; tipo?: string; de?: string; ate?: string; busca?: string }

function onde(f: FiltroLogs) {
  const w = [sql`1=1`];
  if (f.lojaId) w.push(sql`a.loja_id = ${f.lojaId}`);
  if (f.usuarioId) w.push(sql`a.usuario_id = ${f.usuarioId}`);
  if (f.tipo) w.push(sql`a.tipo = ${f.tipo}`);
  if (f.de) w.push(sql`a.em >= (${f.de}::date)::timestamptz`);
  if (f.ate) w.push(sql`a.em < ((${f.ate}::date) + 1)::timestamptz`);
  if (f.busca) { const b = `%${f.busca}%`; w.push(sql`(a.acao ILIKE ${b} OR a.alvo ILIKE ${b} OR a.usuario_nome ILIKE ${b})`); }
  return sql.join(w, sql` AND `);
}

export async function consultar(db: Banco, f: FiltroLogs, limite: number, deslocar: number) {
  const { rows } = await db.execute(sql`
    SELECT a.id, a.em, a.usuario_id AS "usuarioId", a.usuario_nome AS usuario, a.perfil, l.nome AS empresa, a.tipo, a.acao, a.alvo, a.detalhes, a.ip
    FROM auditoria_log a LEFT JOIN lojas l ON l.id = a.loja_id WHERE ${onde(f)} ORDER BY a.em DESC, a.id DESC LIMIT ${limite} OFFSET ${deslocar}`);
  const { rows: t } = await db.execute(sql`SELECT COUNT(*)::int AS n FROM auditoria_log a WHERE ${onde(f)}`);
  return { registros: rows, total: (t[0] as { n: number }).n };
}

export async function usuariosDoLog(db: Banco, lojaId?: string) {
  const { rows } = await db.execute(sql`SELECT usuario_id AS id, MAX(usuario_nome) AS nome FROM auditoria_log WHERE usuario_id IS NOT NULL ${lojaId ? sql`AND loja_id = ${lojaId}` : sql``} GROUP BY usuario_id ORDER BY MAX(usuario_nome)`);
  return rows;
}

/**
 * Registra que alguém que NÃO é o Presidente viu custo (0.0.92). No máximo 1 registro por pessoa e alvo a cada hora.
 * Só leitura: nunca grava o valor do custo.
 */
export async function registrarVisualizacaoCusto(
  db: Banco, usuario: UsuarioSessao, alvo: string, ip?: string, log?: { error: (m: unknown) => void },
): Promise<void> {
  if (usuario.perfil === 'ADMIN') return;
  try {
    const { rows } = await db.execute(sql`
      SELECT 1 FROM auditoria_log WHERE usuario_id = ${usuario.id} AND acao = 'Custo visualizado' AND alvo = ${alvo.slice(0, 200)}
        AND em > NOW() - INTERVAL '1 hour' LIMIT 1`);
    if (rows.length) return;
  } catch (erro) { log?.error(erro); return; }
  await registrar(db, { tipo: 'ORCAMENTO', acao: 'Custo visualizado', alvo, usuario, ip }, log);
}

/**
 * Registra que alguém que NÃO é o Presidente consultou o Catálogo (0.0.95, só leitura). No máximo 1 registro por pessoa a cada hora.
 * Só a tela do Catálogo pede (?consulta=1); o seletor do orçamento não gera registro.
 */
export async function registrarConsultaCatalogo(
  db: Banco, usuario: UsuarioSessao, ip?: string, log?: { error: (m: unknown) => void },
): Promise<void> {
  if (usuario.perfil === 'ADMIN') return;
  try {
    const { rows } = await db.execute(sql`
      SELECT 1 FROM auditoria_log WHERE usuario_id = ${usuario.id} AND acao = 'Catálogo consultado' AND em > NOW() - INTERVAL '1 hour' LIMIT 1`);
    if (rows.length) return;
  } catch (erro) { log?.error(erro); return; }
  await registrar(db, { tipo: 'ORCAMENTO', acao: 'Catálogo consultado', alvo: 'Catálogo', usuario, ip }, log);
}

const SP = (c: string) => `to_char(${c} AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI:SS') || ' (America/Sao_Paulo)'`;
const FOTOS: Record<TipoSnapshot, string> = {
  servico: `SELECT 'Serviço terceirizado nº ' || pedido || ' (' || cliente || ')' AS alvo, jsonb_build_object('situacao', situacao, 'status', status,
      'dataServico', data_servico, 'horaInicio', to_char(hora_inicio, 'HH24:MI'), 'periodo', periodo, 'duracaoHoras', duracao_horas, 'cliente', cliente,
      'endereco', endereco, 'numero', numero, 'produto', produto, 'quantidade', quantidade, 'totalReceber', total_receber, 'extras', extras,
      'responsavelId', responsavel_id, 'observacoes', observacoes, 'motivoCancelamento', motivo_cancelamento) AS dados
    FROM servicos_terceirizados WHERE id = $1`,
  reuniao: `SELECT tipo || ': ' || titulo AS alvo, jsonb_build_object('tipo', tipo, 'titulo', titulo, 'status', status, 'inicio', ${SP('data_inicio')},
      'duracaoHoras', duracao_horas, 'local', local, 'clienteId', cliente_id, 'responsavelId', responsavel_id, 'observacoes', observacoes,
      'motivoCancelamento', motivo_cancelamento) AS dados FROM reunioes WHERE id = $1`,
  orcamento: `SELECT 'Orçamento ' || o.codigo_sequencial || ' v' || o.versao || ' (' || c.nome_completo || ')' AS alvo,
      jsonb_build_object('status', o.status, 'titulo', o.titulo, 'cliente', c.nome_completo, 'subtotal', o.subtotal_venda, 'total', o.valor_total_venda,
      'semaforo', o.semaforo, 'margemLiquidaPct', o.margem_prevista_pct,
      'validadeAte', o.validade_ate, 'formaPagamento', o.forma_pagamento_prevista, 'parcelas', o.parcelas, 'prazoEntregaDias', o.prazo_entrega_dias,
      'garantia', o.garantia_texto, 'condicoesPagamento', o.condicoes_pagamento_texto, 'observacoesCliente', o.observacoes_cliente, 'observacoesInternas', o.observacoes_internas,
      'itens', COALESCE((SELECT jsonb_agg(i.ambiente || ' (' || i.tipo_item || '): ' || COALESCE(i.descricao_comercial, '') || ' - R$ ' || i.venda_total_item
         || COALESCE((SELECT ' [ajustes: ' || string_agg(a->>'tipo' || ' ' || (a->>'sku') || COALESCE(' -> ' || (a->>'novoSku'), '') || COALESCE(' x' || (a->>'quantidade'), '')
            || COALESCE(' (' || (a->>'motivo') || ')', ''), '; ') || ']' FROM jsonb_array_elements(i.ajustes) a HAVING COUNT(*) > 0), '') ORDER BY i.ordem)
         FROM orcamento_itens_compostos i WHERE i.orcamento_id = o.id), '[]'::jsonb)) AS dados
    FROM orcamentos o JOIN clientes c ON c.id = o.cliente_id WHERE o.id = $1`,
  medicao: `SELECT 'Visita ' || numero AS alvo, jsonb_build_object('numero', numero, 'status', status, 'inicio', ${SP('data_agendada')},
      'duracaoHoras', duracao_horas, 'clienteId', cliente_id, 'responsavelId', tecnico_id, 'observacoes', observacoes,
      'motivoCancelamento', motivo_cancelamento) AS dados FROM medicoes WHERE id = $1`,
  pedido: `SELECT 'Pedido ' || p.numero_pedido AS alvo, jsonb_build_object('status', p.status_operacional, 'previsaoEntrega', to_char(p.data_previsao_entrega, 'YYYY-MM-DD'),
      'instalacaoAgendada', to_char(p.data_instalacao_agendada AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD"T"HH24:MI'), 'duracaoHoras', p.instalacao_duracao_horas,
      'instalador', f.nome_fantasia, 'instalacaoRealizada', to_char(p.data_instalacao_realizada AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD'), 'obsInstalacao', p.obs_instalacao) AS dados
    FROM pedidos p LEFT JOIN fornecedores f ON f.id = p.instalador_fornecedor_id WHERE p.id = $1`,
  postagem: `SELECT 'Criativo ' || titulo AS alvo, jsonb_build_object('titulo', titulo, 'rede', rede, 'formato', formato, 'modelo', modelo, 'status', status,
      'data', to_char(data_postagem, 'YYYY-MM-DD'), 'horario', to_char(horario, 'HH24:MI'), 'legenda', legenda, 'observacao', observacao,
      'linkPublicado', link_publicado, 'campanhaId', campanha_id) AS dados FROM social_postagens WHERE id = $1`,
  cliente: `SELECT 'Cliente ' || nome_completo AS alvo, jsonb_build_object('nome', nome_completo, 'ativo', ativo, 'telefone', telefone_whatsapp,
      'telefoneSecundario', telefone_secundario, 'email', email, 'cep', cep, 'logradouro', logradouro, 'numero', numero, 'complemento', complemento,
      'bairro', bairro, 'cidade', cidade, 'uf', uf, 'tipoImovel', tipo_imovel, 'origemLead', origem_lead, 'responsavelId', vendedor_responsavel_id) AS dados
    FROM clientes WHERE id = $1`,
  // Campos do robô do modelo pronto (código, limites, folga/motorizável, liberado_robo); id é UUID global, então a
  // UNION busca em qualquer uma das duas tabelas sem precisar saber o tipo de antemão.
  modelo: `SELECT 'Modelo ' || nome AS alvo, jsonb_build_object('tabela', 'CORTINA', 'codigoRobo', codigo_robo, 'liberadoRobo', liberado_robo,
      'larguraMinM', larg_min_robo_m, 'larguraMaxM', larg_max_robo_m, 'alturaMinM', alt_min_robo_m, 'alturaMaxM', alt_max_robo_m,
      'folgaLarguraM', folga_largura_m, 'folgaAlturaM', folga_altura_m) AS dados FROM modelos_cortina WHERE id = $1
    UNION ALL
    SELECT 'Modelo ' || nome AS alvo, jsonb_build_object('tabela', 'PERSIANA', 'codigoRobo', codigo_robo, 'liberadoRobo', liberado_robo,
      'larguraMinM', larg_min_robo_m, 'larguraMaxM', larg_max_robo_m, 'alturaMinM', alt_min_robo_m, 'alturaMaxM', alt_max_robo_m,
      'areaMaxM2', area_max_robo_m2, 'motorizavel', motorizavel) AS dados FROM modelos_persiana WHERE id = $1`,
};

/** Estado do registro (API v1) para o antes/depois da auditoria. */
export async function fotoDoAlvo(db: Banco, tipo: TipoSnapshot, id: unknown): Promise<{ alvo: string; dados: Record<string, unknown> } | null> {
  if (typeof id !== 'string' || !UUID.test(id)) return null;
  try {
    const { rows } = await db.execute(sql.raw(FOTOS[tipo].replace('$1', `'${id}'`)));
    const r = rows[0] as { alvo: string; dados: Record<string, unknown> } | undefined;
    return r ?? null;
  } catch { return null; }
}
