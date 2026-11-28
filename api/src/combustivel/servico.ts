import { sql, type SQL } from 'drizzle-orm';
import { d } from '@sistema/motor-calculo';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import {
  agruparCiclos, chaveEndereco, enderecoCliente, NOME_PONTO, somarViagens, TIPOS_VIAGEM, totaisViagem, trechosDaRota,
  type Ponto, type TipoViagem, type Trecho,
} from './calculo.js';
import { ErroMapa, metrosEntre, type ServicoMapas } from './mapas.js';

/**
 * Custo operacional de combustível por cliente. INTERNO E CONFIDENCIAL: só o administrador
 * (permissão financeiro.gerenciar). Nada daqui vai para proposta, PDF ou WhatsApp do cliente.
 *
 * Viagens nascem sozinhas quando a medição é registrada (base -> cliente -> base) e quando o cliente
 * assina o aceite da instalação (base -> fábrica -> cliente -> base). Visitas a mais são lançadas no
 * pedido. O km vem do Google Maps (com cache por par de endereços) ou é digitado.
 */

type Tx = Parameters<Parameters<Banco['transaction']>[0]>[0];
type Exec = Banco | Tx;

export class ErroCombustivel extends Error {
  constructor(message: string, public status = 400) { super(message); }
}

async function linhas<T>(db: Exec, q: SQL): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

// ------------------------------------------------------------------ configuração

export type ConfigCombustivel = {
  enderecoBase: string; nomeFabrica: string; enderecoFabrica: string; kmPorLitro: string; precoLitro: string;
  atualizadoEm: string | null;
};

export async function lerConfigCombustivel(db: Exec, lojaId: string): Promise<ConfigCombustivel> {
  const [c] = await linhas<ConfigCombustivel>(db, sql`
    SELECT endereco_base AS "enderecoBase", nome_fabrica AS "nomeFabrica", endereco_fabrica AS "enderecoFabrica",
           km_por_litro::text AS "kmPorLitro", preco_litro::text AS "precoLitro", atualizado_em AS "atualizadoEm"
      FROM combustivel_config WHERE loja_id = ${lojaId}`);
  if (c) return c;
  // Loja criada depois da migração: nasce com os valores do Gabriel.
  await db.execute(sql`INSERT INTO combustivel_config (loja_id, endereco_base, nome_fabrica, endereco_fabrica, km_por_litro, preco_litro)
    VALUES (${lojaId}, 'Rua Rosamélia de Oliveira, 666 - Curitiba - PR', 'Slim Persianas', 'Rua Cezinando Dias Paredes, 100 - Curitiba - PR', 8, 6.50)
    ON CONFLICT DO NOTHING`);
  return lerConfigCombustivel(db, lojaId);
}

export async function salvarConfigCombustivel(db: Banco, lojaId: string, usuarioId: string, c: Omit<ConfigCombustivel, 'atualizadoEm'>) {
  await lerConfigCombustivel(db, lojaId);
  await db.execute(sql`UPDATE combustivel_config SET endereco_base = ${c.enderecoBase}, nome_fabrica = ${c.nomeFabrica},
      endereco_fabrica = ${c.enderecoFabrica}, km_por_litro = ${c.kmPorLitro}, preco_litro = ${c.precoLitro},
      atualizado_em = NOW(), atualizado_por_id = ${usuarioId}
    WHERE loja_id = ${lojaId}`);
}

// ------------------------------------------------------------------ distâncias (com cache)

async function kmEntre(db: Exec, mapas: ServicoMapas, origem: string, destino: string): Promise<{ km: string; fonte: 'MAPA' | 'MANUAL' }> {
  const o = chaveEndereco(origem), dd = chaveEndereco(destino);
  const [c] = await linhas<{ metros: number; fonte: 'MAPA' | 'MANUAL' }>(db, sql`
    SELECT metros, fonte FROM distancias_cache WHERE origem = ${o} AND destino = ${dd}`);
  if (c) return { km: d(c.metros).div(1000).toFixed(2), fonte: c.fonte };
  const metros = await metrosEntre(mapas, origem, destino);
  await db.execute(sql`INSERT INTO distancias_cache (origem, destino, metros, fonte) VALUES (${o}, ${dd}, ${metros}, 'MAPA')
    ON CONFLICT (origem, destino) DO NOTHING`);
  return { km: d(metros).div(1000).toFixed(2), fonte: 'MAPA' };
}

// ------------------------------------------------------------------ viagens

type LinhaViagem = {
  id: string; clienteId: string; clienteNome: string; pedidoId: string | null; pedidoNumero: string | null;
  medicaoId: string | null; medicaoNumero: string | null; tipo: TipoViagem; data: string; automatica: boolean;
  trechos: Trecho[]; kmTotal: string | null; kmPorLitro: string; precoLitro: string; litros: string | null; custo: string | null;
  pendencia: string | null; observacao: string | null;
};

const SELECT_VIAGEM = sql`
  SELECT v.id, v.cliente_id AS "clienteId", c.nome_completo AS "clienteNome", v.pedido_id AS "pedidoId", p.numero_pedido AS "pedidoNumero",
         v.medicao_id AS "medicaoId", m.numero AS "medicaoNumero", v.tipo, to_char(v.data, 'YYYY-MM-DD') AS data,
         (v.origem_evento IS NOT NULL) AS automatica, v.trechos, v.km_total::text AS "kmTotal", v.km_por_litro::text AS "kmPorLitro",
         v.preco_litro::text AS "precoLitro", v.litros::text AS litros, v.custo::text AS custo, v.pendencia, v.observacao
    FROM viagens_combustivel v
    JOIN clientes c ON c.id = v.cliente_id
    LEFT JOIN pedidos p ON p.id = v.pedido_id
    LEFT JOIN medicoes m ON m.id = v.medicao_id`;

function montar(v: LinhaViagem) {
  return {
    ...v,
    tipoNome: TIPOS_VIAGEM[v.tipo]?.nome ?? v.tipo,
    trechos: v.trechos.map((t) => ({ ...t, nome: t.de && t.para ? `${NOME_PONTO[t.de]} → ${NOME_PONTO[t.para]}` : 'Ida e volta (km digitado)' })),
  };
}
export type Viagem = ReturnType<typeof montar>;

async function lerViagem(db: Exec, lojaId: string, id: string): Promise<LinhaViagem | null> {
  const [v] = await linhas<LinhaViagem>(db, sql`${SELECT_VIAGEM} WHERE v.id = ${id} AND v.loja_id = ${lojaId}`);
  return v ?? null;
}

async function enderecosDo(db: Exec, lojaId: string, clienteId: string): Promise<Record<Ponto, string | null>> {
  const cfg = await lerConfigCombustivel(db, lojaId);
  const [c] = await linhas<Parameters<typeof enderecoCliente>[0]>(db, sql`
    SELECT logradouro, numero, bairro, cidade, uf, cep FROM clientes WHERE id = ${clienteId}`);
  return { BASE: cfg.enderecoBase, FABRICA: cfg.enderecoFabrica, CLIENTE: c ? enderecoCliente(c) : null };
}

export type EntradaViagem = {
  lojaId: string; clienteId: string; pedidoId?: string | null; medicaoId?: string | null;
  tipo: TipoViagem; data: string; origemEvento?: string | null; usuarioId?: string | null;
  observacao?: string | null; kmManual?: string | null;
};

/**
 * Cria a viagem com os trechos da rota do tipo (ainda sem km). Evento repetido (mesma medição ou
 * mesmo aceite) não duplica: só acerta a data. Devolve o id.
 */
export async function criarViagem(db: Exec, e: EntradaViagem): Promise<string> {
  const cfg = await lerConfigCombustivel(db, e.lojaId);
  if (e.origemEvento) {
    const [ja] = await linhas<{ id: string }>(db, sql`
      UPDATE viagens_combustivel SET data = ${e.data}::date, atualizado_em = NOW() WHERE origem_evento = ${e.origemEvento} RETURNING id`);
    if (ja) return ja.id;
  }
  const trechos = trechosDaRota(e.tipo, await enderecosDo(db, e.lojaId, e.clienteId));
  if (e.tipo === 'OUTRA' && e.kmManual) trechos[0]!.km = d(e.kmManual).toFixed(2);
  const t = totaisViagem(trechos, cfg.kmPorLitro, cfg.precoLitro);
  const [v] = await linhas<{ id: string }>(db, sql`
    INSERT INTO viagens_combustivel (loja_id, cliente_id, pedido_id, medicao_id, tipo, data, origem_evento, trechos,
      km_total, km_por_litro, preco_litro, litros, custo, observacao, criado_por_id)
    VALUES (${e.lojaId}, ${e.clienteId}, ${e.pedidoId ?? null}, ${e.medicaoId ?? null}, ${e.tipo}, ${e.data}::date, ${e.origemEvento ?? null},
      ${JSON.stringify(trechos)}::jsonb, ${t.kmTotal}, ${cfg.kmPorLitro}, ${cfg.precoLitro}, ${t.litros}, ${t.custo},
      ${e.observacao ?? null}, ${e.usuarioId ?? null})
    ON CONFLICT (origem_evento) DO UPDATE SET data = EXCLUDED.data
    RETURNING id`);
  return v!.id;
}

async function gravarTrechos(db: Exec, id: string, trechos: Trecho[], kmPorLitro: string, precoLitro: string, pendencia: string | null) {
  const t = totaisViagem(trechos, kmPorLitro, precoLitro);
  await db.execute(sql`UPDATE viagens_combustivel SET trechos = ${JSON.stringify(trechos)}::jsonb, km_total = ${t.kmTotal},
      litros = ${t.litros}, custo = ${t.custo}, km_por_litro = ${kmPorLitro}, preco_litro = ${precoLitro},
      pendencia = ${t.custo == null ? pendencia : null}, atualizado_em = NOW()
    WHERE id = ${id}`);
}

/**
 * Busca o km dos trechos que ainda não têm (cache primeiro, depois o mapa). O que não der fica
 * pendente com o motivo, para o administrador digitar ou tentar de novo.
 * refazer = true: lê de novo endereços, km/litro e preço atuais e recalcula todos os trechos do mapa.
 */
export async function calcularViagem(db: Exec, mapas: ServicoMapas, lojaId: string, id: string, refazer = false) {
  const v = await lerViagem(db, lojaId, id);
  if (!v) throw new ErroCombustivel('Viagem não encontrada.', 404);
  let trechos = v.trechos;
  let { kmPorLitro, precoLitro } = v;
  if (refazer) {
    const cfg = await lerConfigCombustivel(db, lojaId);
    ({ kmPorLitro, precoLitro } = cfg);
    if (v.tipo !== 'OUTRA') {
      const novos = trechosDaRota(v.tipo, await enderecosDo(db, lojaId, v.clienteId));
      // Mantém o km digitado à mão quando o trecho é o mesmo.
      trechos = novos.map((n, i) => {
        const a = v.trechos[i];
        return a && a.fonte === 'MANUAL' && a.deEndereco === n.deEndereco && a.paraEndereco === n.paraEndereco ? a : n;
      });
    }
  }
  let pendencia: string | null = null;
  for (const t of trechos) {
    if (t.km != null) continue;
    if (!t.de || !t.para) { pendencia = 'Digite o km da ida e volta.'; continue; }
    if (!t.deEndereco || !t.paraEndereco) {
      pendencia = 'Cliente sem endereço completo no cadastro (rua e cidade): complete o cadastro ou digite o km.';
      continue;
    }
    try {
      const r = await kmEntre(db, mapas, t.deEndereco, t.paraEndereco);
      t.km = r.km; t.fonte = r.fonte;
    } catch (e) {
      if (!(e instanceof ErroMapa)) throw e;
      pendencia = e.message;
    }
  }
  await gravarTrechos(db, id, trechos, kmPorLitro, precoLitro, pendencia);
  return montar((await lerViagem(db, lojaId, id))!);
}

/** km digitado num trecho. Também fica guardado para as próximas viagens com o mesmo par de endereços. */
export async function definirKmTrecho(db: Banco, lojaId: string, id: string, indice: number, km: string) {
  return db.transaction(async (tx) => {
    const v = await lerViagem(tx, lojaId, id);
    if (!v) throw new ErroCombustivel('Viagem não encontrada.', 404);
    const t = v.trechos[indice];
    if (!t) throw new ErroCombustivel('Trecho não encontrado.', 404);
    t.km = d(km).toFixed(2); t.fonte = 'MANUAL';
    if (t.deEndereco && t.paraEndereco) {
      const metros = d(km).mul(1000).round().toNumber();
      await tx.execute(sql`INSERT INTO distancias_cache (origem, destino, metros, fonte)
        VALUES (${chaveEndereco(t.deEndereco)}, ${chaveEndereco(t.paraEndereco)}, ${metros}, 'MANUAL')
        ON CONFLICT (origem, destino) DO UPDATE SET metros = EXCLUDED.metros, fonte = 'MANUAL', consultado_em = NOW()`);
    }
    const resto = v.trechos.some((x) => x.km == null) ? v.pendencia : null;
    await gravarTrechos(tx, id, v.trechos, v.kmPorLitro, v.precoLitro, resto);
    return montar((await lerViagem(tx, lojaId, id))!);
  });
}

export async function editarViagem(db: Banco, lojaId: string, id: string, e: { data?: string; observacao?: string | null }) {
  const r = await db.execute(sql`UPDATE viagens_combustivel SET data = COALESCE(${e.data ?? null}::date, data),
      observacao = CASE WHEN ${e.observacao === undefined} THEN observacao ELSE ${e.observacao ?? null} END, atualizado_em = NOW()
    WHERE id = ${id} AND loja_id = ${lojaId}`);
  if (!r.rowCount) throw new ErroCombustivel('Viagem não encontrada.', 404);
}

export async function apagarViagem(db: Banco, lojaId: string, id: string) {
  const r = await db.execute(sql`DELETE FROM viagens_combustivel WHERE id = ${id} AND loja_id = ${lojaId}`);
  if (!r.rowCount) throw new ErroCombustivel('Viagem não encontrada.', 404);
}

// ------------------------------------------------------------------ viagens automáticas

/** Medição registrada na obra: viagem base -> cliente -> base no dia da medição. */
export async function viagemDaMedicao(db: Banco, mapas: ServicoMapas, medicaoId: string) {
  const [m] = await linhas<{ lojaId: string; clienteId: string; data: string; pedidoId: string | null; usuarioId: string | null }>(db, sql`
    SELECT m.loja_id AS "lojaId", m.cliente_id AS "clienteId",
           to_char((m.data_realizada AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS data,
           p.id AS "pedidoId", m.registrado_por_id AS "usuarioId"
      FROM medicoes m
      LEFT JOIN orcamentos o ON o.id = m.orcamento_id
      LEFT JOIN pedidos p ON p.grupo_orcamento_id = o.grupo_id
     WHERE m.id = ${medicaoId} AND m.data_realizada IS NOT NULL`);
  if (!m) return null;
  const id = await criarViagem(db, {
    lojaId: m.lojaId, clienteId: m.clienteId, pedidoId: m.pedidoId, medicaoId, tipo: 'MEDICAO', data: m.data,
    origemEvento: `MEDICAO:${medicaoId}`, usuarioId: m.usuarioId,
  });
  return calcularViagem(db, mapas, m.lojaId, id);
}

/** Aceite do cliente (instalação feita): base -> fábrica (buscar material) -> cliente -> base. */
export async function viagemDaInstalacao(db: Banco, mapas: ServicoMapas, pedidoId: string) {
  const [p] = await linhas<{ lojaId: string; clienteId: string; data: string; usuarioId: string | null }>(db, sql`
    SELECT p.loja_id AS "lojaId", p.cliente_id AS "clienteId",
           to_char((a.assinado_em AT TIME ZONE 'America/Sao_Paulo')::date, 'YYYY-MM-DD') AS data, a.usuario_id AS "usuarioId"
      FROM pedidos p JOIN pedido_aceites a ON a.pedido_id = p.id WHERE p.id = ${pedidoId}`);
  if (!p) return null;
  const id = await criarViagem(db, {
    lojaId: p.lojaId, clienteId: p.clienteId, pedidoId, tipo: 'INSTALACAO', data: p.data,
    origemEvento: `ACEITE:${pedidoId}`, usuarioId: p.usuarioId,
  });
  return calcularViagem(db, mapas, p.lojaId, id);
}

// ------------------------------------------------------------------ consultas

/** Viagens ligadas ao pedido (inclui medições do mesmo projeto feitas antes de virar pedido). */
export async function combustivelDoPedido(db: Banco, lojaId: string, pedidoId: string) {
  const vs = (await linhas<LinhaViagem>(db, sql`${SELECT_VIAGEM}
    WHERE v.loja_id = ${lojaId} AND (v.pedido_id = ${pedidoId} OR v.medicao_id IN (
      SELECT m2.id FROM medicoes m2 JOIN orcamentos o2 ON o2.id = m2.orcamento_id
        JOIN pedidos p2 ON p2.grupo_orcamento_id = o2.grupo_id WHERE p2.id = ${pedidoId}))
    ORDER BY v.data, v.criado_em`)).map(montar);
  const [p] = await linhas<{ clienteId: string }>(db, sql`SELECT cliente_id AS "clienteId" FROM pedidos WHERE id = ${pedidoId}`);
  const ciclos = p ? (await combustivelDoCliente(db, lojaId, p.clienteId)).ciclos : [];
  const ids = new Set(vs.map((v) => v.id));
  // Ciclo(s) do cliente em que as viagens deste pedido caem (podem incluir outro pedido do mesmo cliente).
  const ciclosDoPedido = ciclos.filter((c) => c.viagens.some((v) => ids.has(v.id)))
    .map(({ viagens, ...resto }) => ({ ...resto, outrosPedidos: viagens.some((v) => !ids.has(v.id)) }));
  return { viagens: vs, total: somarViagens(vs), ciclos: ciclosDoPedido, config: await lerConfigCombustivel(db, lojaId) };
}

export async function combustivelDoCliente(db: Banco, lojaId: string, clienteId: string) {
  const vs = (await linhas<LinhaViagem>(db, sql`${SELECT_VIAGEM}
    WHERE v.loja_id = ${lojaId} AND v.cliente_id = ${clienteId} ORDER BY v.data, v.criado_em`)).map(montar);
  const hoje = hojeLoja();
  const ciclos = agruparCiclos(vs).map((c) => ({ ...c, resumo: somarViagens(c.viagens), atual: hoje <= c.fim })).reverse();
  return { ciclos, total: somarViagens(vs) };
}

/** Relatório do mês (AAAA-MM): por cliente, com as viagens do mês. */
export async function relatorioMes(db: Banco, lojaId: string, mes: string) {
  const inicio = `${mes}-01`;
  const vs = (await linhas<LinhaViagem>(db, sql`${SELECT_VIAGEM}
    WHERE v.loja_id = ${lojaId} AND v.data >= ${inicio}::date AND v.data < (${inicio}::date + INTERVAL '1 month')
    ORDER BY c.nome_completo, v.data, v.criado_em`)).map(montar);
  const porCliente = new Map<string, Viagem[]>();
  for (const v of vs) porCliente.set(v.clienteId, [...(porCliente.get(v.clienteId) ?? []), v]);
  const clientes = [...porCliente.values()].map((lista) => ({
    clienteId: lista[0]!.clienteId, clienteNome: lista[0]!.clienteNome,
    pedidos: [...new Set(lista.map((v) => v.pedidoNumero).filter(Boolean))] as string[],
    ...somarViagens(lista),
  })).sort((a, b) => Number(b.custo) - Number(a.custo));
  // Últimos 12 meses, para comparar.
  const meses = await linhas<{ mes: string; viagens: number; km: string; custo: string; pendentes: number }>(db, sql`
    SELECT to_char(date_trunc('month', data), 'YYYY-MM') AS mes, COUNT(*)::int AS viagens,
           COALESCE(SUM(km_total), 0)::text AS km, COALESCE(SUM(custo), 0)::text AS custo,
           COUNT(*) FILTER (WHERE custo IS NULL)::int AS pendentes
      FROM viagens_combustivel
     WHERE loja_id = ${lojaId} AND data >= (${inicio}::date - INTERVAL '11 months') AND data < (${inicio}::date + INTERVAL '1 month')
     GROUP BY 1 ORDER BY 1 DESC`);
  return { mes, total: somarViagens(vs), clientes, viagens: vs, meses };
}

export async function viagensPendentes(db: Banco, lojaId: string) {
  return (await linhas<LinhaViagem>(db, sql`${SELECT_VIAGEM}
    WHERE v.loja_id = ${lojaId} AND v.custo IS NULL ORDER BY v.data DESC LIMIT 100`)).map(montar);
}
