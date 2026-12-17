import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import type { UsuarioSessao } from '../auth/sessao.js';
import { pode } from '../auth/permissoes.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { TZ, type Periodo } from '../agenda/intervalo.js';
import { carregarCompromissos, chaveEndereco, temEnderecoUtil, textoEndereco, type Comp } from './compromissos.js';
import { provedor, type Endereco } from './provedores.js';
import {
  chavePar, chavePonto, haversineKm, HORARIO_PERIODO, hhmm, melhorProposta, NOME_TIPO, problemas, type Config, type Contexto, type Dist, type Item, type Ponto, type Problema, type Proposta, type Tipo,
} from './regras.js';

/**
 * Logística da Agenda por proximidade (Gabriel, 16/12/2026). O sistema SÓ SUGERE: nada é reagendado sem o clique de confirmação
 * (remarcarComConfirmacao). Base, rota e sugestões só para o Presidente. Tudo por empresa (loja_id).
 */
export class ErroLogistica extends Error {
  constructor(msg: string, public status = 400, public extra?: Record<string, unknown>) { super(msg); }
}
export const ehPresidente = (u: UsuarioSessao) => u.perfil === 'ADMIN';
export function exigirPresidente(u: UsuarioSessao) {
  if (!ehPresidente(u)) throw new ErroLogistica('Acesso não autorizado para o seu perfil', 403);
}
const TIPOS: Tipo[] = ['MEDICAO', 'INSTALACAO', 'REUNIAO', 'TERCEIRIZADO'];
export const ehTipo = (v: unknown): v is Tipo => typeof v === 'string' && (TIPOS as string[]).includes(v);

// ------------------------------------------------------------------ configuração (base, raio, combustível)

export type ConfigLogistica = {
  base: { cep: string | null; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; lat: number | null; lon: number | null; origem: string | null; status: string } | null;
  raioKm: number; economiaMinKm: number; economiaMinMin: number;
  consumoKmL: number | null; precoCombustivel: number | null; precoAtualizadoEm: string | null;
};

type LinhaConfig = {
  base_cep: string | null; base_logradouro: string | null; base_numero: string | null; base_bairro: string | null; base_cidade: string | null; base_uf: string | null;
  base_lat: number | null; base_lon: number | null; base_origem: string | null; base_status: string; base_chave: string | null;
  raio_km: string; economia_min_km: string; economia_min_min: number; consumo_km_l: string | null; preco_combustivel: string | null; preco_atualizado_em: string | null;
};

async function linhaConfig(db: Banco, lojaId: string): Promise<LinhaConfig | null> {
  const { rows } = await db.execute(sql`SELECT base_cep, base_logradouro, base_numero, base_bairro, base_cidade, base_uf, base_lat, base_lon, base_origem, base_status, base_chave,
      raio_km, economia_min_km, economia_min_min, consumo_km_l, preco_combustivel, to_char(preco_atualizado_em, 'YYYY-MM-DD') AS preco_atualizado_em
    FROM logistica_config WHERE loja_id = ${lojaId}`);
  return (rows[0] as unknown as LinhaConfig | undefined) ?? null;
}

export async function lerConfig(db: Banco, lojaId: string): Promise<ConfigLogistica> {
  const c = await linhaConfig(db, lojaId);
  const temBase = !!c && !!(c.base_cep || c.base_logradouro);
  return {
    base: temBase ? { cep: c!.base_cep, logradouro: c!.base_logradouro, numero: c!.base_numero, bairro: c!.base_bairro, cidade: c!.base_cidade, uf: c!.base_uf, lat: c!.base_lat, lon: c!.base_lon, origem: c!.base_origem, status: c!.base_status } : null,
    raioKm: Number(c?.raio_km ?? 15), economiaMinKm: Number(c?.economia_min_km ?? 10), economiaMinMin: Number(c?.economia_min_min ?? 30),
    consumoKmL: c?.consumo_km_l ? Number(c.consumo_km_l) : null, precoCombustivel: c?.preco_combustivel ? Number(c.preco_combustivel) : null, precoAtualizadoEm: c?.preco_atualizado_em ?? null,
  };
}

export type EntradaConfig = {
  base?: { cep?: string | null; logradouro?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null } | null;
  raioKm?: number; economiaMinKm?: number; economiaMinMin?: number;
  consumoKmL?: number | null; precoCombustivel?: number | null;
};

const vazio = (v?: string | null) => (v?.trim() ? v.trim() : null);

export async function salvarConfig(db: Banco, u: UsuarioSessao, e: EntradaConfig): Promise<ConfigLogistica> {
  exigirPresidente(u);
  const atual = await linhaConfig(db, u.lojaId);
  await db.execute(sql`INSERT INTO logistica_config (loja_id) VALUES (${u.lojaId}) ON CONFLICT (loja_id) DO NOTHING`);
  if (e.raioKm !== undefined) await db.execute(sql`UPDATE logistica_config SET raio_km = ${e.raioKm} WHERE loja_id = ${u.lojaId}`);
  if (e.economiaMinKm !== undefined) await db.execute(sql`UPDATE logistica_config SET economia_min_km = ${e.economiaMinKm} WHERE loja_id = ${u.lojaId}`);
  if (e.economiaMinMin !== undefined) await db.execute(sql`UPDATE logistica_config SET economia_min_min = ${e.economiaMinMin} WHERE loja_id = ${u.lojaId}`);
  // Combustível em R$: só com dado digitado por ele; a data do preço é a do dia em que ele atualiza.
  if (e.consumoKmL !== undefined) await db.execute(sql`UPDATE logistica_config SET consumo_km_l = ${e.consumoKmL} WHERE loja_id = ${u.lojaId}`);
  if (e.precoCombustivel !== undefined) {
    await db.execute(sql`UPDATE logistica_config SET preco_combustivel = ${e.precoCombustivel}, preco_atualizado_em = ${e.precoCombustivel === null ? null : hojeLoja()}::date WHERE loja_id = ${u.lojaId}`);
  }
  if (e.base !== undefined) {
    if (e.base === null) {
      await db.execute(sql`UPDATE logistica_config SET base_cep = NULL, base_logradouro = NULL, base_numero = NULL, base_bairro = NULL, base_cidade = NULL, base_uf = NULL,
        base_lat = NULL, base_lon = NULL, base_origem = NULL, base_status = 'PENDENTE', base_chave = NULL WHERE loja_id = ${u.lojaId}`);
    } else {
      const end: Endereco = { cep: vazio(e.base.cep), logradouro: vazio(e.base.logradouro), numero: vazio(e.base.numero), bairro: vazio(e.base.bairro), cidade: vazio(e.base.cidade), uf: vazio(e.base.uf)?.toUpperCase() ?? null };
      if (!temEnderecoUtil(end)) throw new ErroLogistica('Informe o CEP ou a rua, o número, o bairro e a cidade da base.');
      const chave = chaveEndereco(end);
      // Mesmo endereço: mantém o ponto (inclusive o ajuste manual). Endereço novo: procura o ponto de novo.
      if (atual?.base_chave !== chave) {
        await db.execute(sql`UPDATE logistica_config SET base_cep = ${end.cep}, base_logradouro = ${end.logradouro}, base_numero = ${end.numero}, base_bairro = ${end.bairro},
          base_cidade = ${end.cidade}, base_uf = ${end.uf}, base_lat = NULL, base_lon = NULL, base_origem = NULL, base_status = 'PENDENTE', base_chave = ${chave} WHERE loja_id = ${u.lojaId}`);
        await localizarBase(db, u.lojaId);
      }
    }
  }
  await db.execute(sql`UPDATE logistica_config SET atualizado_em = NOW(), atualizado_por_id = ${u.id} WHERE loja_id = ${u.lojaId}`);
  return lerConfig(db, u.lojaId);
}

export async function localizarBase(db: Banco, lojaId: string): Promise<void> {
  const c = await linhaConfig(db, lojaId);
  if (!c || c.base_origem === 'MANUAL') return;
  const end: Endereco = { cep: c.base_cep, logradouro: c.base_logradouro, numero: c.base_numero, bairro: c.base_bairro, cidade: c.base_cidade, uf: c.base_uf };
  const r = await geocodificarComCache(db, lojaId, end, null);
  if ('achou' in r) {
    await db.execute(sql`UPDATE logistica_config SET base_lat = ${r.achou.lat}, base_lon = ${r.achou.lon}, base_origem = ${r.achou.origem}, base_status = 'OK' WHERE loja_id = ${lojaId}`);
  } else {
    await db.execute(sql`UPDATE logistica_config SET base_status = ${r.falha === 'nao_achou' ? 'SEM_LOCALIZACAO' : 'PENDENTE'} WHERE loja_id = ${lojaId}`);
  }
}

export async function ajustarPinoBase(db: Banco, u: UsuarioSessao, pino: Ponto | null): Promise<ConfigLogistica> {
  exigirPresidente(u);
  await db.execute(sql`INSERT INTO logistica_config (loja_id) VALUES (${u.lojaId}) ON CONFLICT (loja_id) DO NOTHING`);
  if (pino) {
    validarPino(pino);
    await db.execute(sql`UPDATE logistica_config SET base_lat = ${pino.lat}, base_lon = ${pino.lon}, base_origem = 'MANUAL', base_status = 'OK', atualizado_em = NOW() WHERE loja_id = ${u.lojaId}`);
  } else {
    await db.execute(sql`UPDATE logistica_config SET base_lat = NULL, base_lon = NULL, base_origem = NULL, base_status = 'PENDENTE', atualizado_em = NOW() WHERE loja_id = ${u.lojaId}`);
    await localizarBase(db, u.lojaId);
  }
  return lerConfig(db, u.lojaId);
}

function validarPino(p: Ponto) {
  // Brasil: latitude -34 a 6 e longitude -75 a -32.
  if (!Number.isFinite(p.lat) || !Number.isFinite(p.lon) || p.lat < -34 || p.lat > 6 || p.lon < -75 || p.lon > -32) throw new ErroLogistica('Posição fora do Brasil.');
}

// ------------------------------------------------------------------ geocodificação (cache permanente, 1 consulta por endereço)

type RespGeo = Awaited<ReturnType<ReturnType<typeof provedor>['geocodificar']>>;

async function geocodificarComCache(db: Banco, lojaId: string, e: Endereco, dica: { cidade?: string | null; uf?: string | null } | null): Promise<RespGeo> {
  const chave = chaveEndereco(e);
  const { rows } = await db.execute(sql`SELECT lat, lon, origem, encontrado, (consultado_em > NOW() - INTERVAL '30 days') AS recente FROM geo_cache WHERE loja_id = ${lojaId} AND chave = ${chave}`);
  const c = rows[0] as { lat: number | null; lon: number | null; origem: 'CEP' | 'ENDERECO' | null; encontrado: boolean; recente: boolean } | undefined;
  if (c?.encontrado && c.lat !== null && c.lon !== null && c.origem) return { achou: { lat: c.lat, lon: c.lon, origem: c.origem } };
  if (c && !c.encontrado && c.recente) return { falha: 'nao_achou' };
  // Só rua, número, bairro, cidade e CEP vão para o provedor (nada do cliente).
  const r = await provedor().geocodificar({ cep: e.cep, logradouro: e.logradouro, numero: e.numero, bairro: e.bairro, cidade: e.cidade, uf: e.uf, texto: e.texto }, dica ?? undefined);
  if ('achou' in r) {
    await db.execute(sql`INSERT INTO geo_cache (loja_id, chave, lat, lon, origem, encontrado) VALUES (${lojaId}, ${chave}, ${r.achou.lat}, ${r.achou.lon}, ${r.achou.origem}, true)
      ON CONFLICT (loja_id, chave) DO UPDATE SET lat = EXCLUDED.lat, lon = EXCLUDED.lon, origem = EXCLUDED.origem, encontrado = true, consultado_em = NOW()`);
  } else if (r.falha === 'nao_achou') {
    await db.execute(sql`INSERT INTO geo_cache (loja_id, chave, encontrado) VALUES (${lojaId}, ${chave}, false)
      ON CONFLICT (loja_id, chave) DO UPDATE SET lat = NULL, lon = NULL, origem = NULL, encontrado = false, consultado_em = NOW()`);
  }
  return r;
}

/** Procura o ponto do compromisso (se ainda não tem, se o endereço mudou ou se `forcar`). Ajuste manual nunca é sobrescrito. Nunca lança erro de provedor. */
export async function localizar(db: Banco, c: Comp, forcar = false): Promise<Comp['local']> {
  const l = c.local;
  if (l.origem === 'MANUAL' && l.status === 'OK') return l;
  const velho = l.existe && l.enderecoChave !== c.chaveEndereco;
  if (!forcar && l.existe && !velho && (l.status === 'OK' || l.status === 'SEM_LOCALIZACAO')) return l;
  const { tipo, id } = c.item;
  const guardar = (status: string, lat: number | null, lon: number | null, origem: string | null, tentativas: number, depois: string | null) => db.execute(sql`
    INSERT INTO locais_compromisso (loja_id, tipo, compromisso_id, status, lat, lon, origem, endereco_chave, tentativas, tentar_apos, localizado_em)
    VALUES (${c.lojaId}, ${tipo}, ${id}::uuid, ${status}, ${lat}, ${lon}, ${origem}, ${c.chaveEndereco}, ${tentativas}, ${depois}::timestamptz, ${status === 'OK' ? sql`NOW()` : null})
    ON CONFLICT (tipo, compromisso_id) DO UPDATE SET status = EXCLUDED.status, lat = EXCLUDED.lat, lon = EXCLUDED.lon, origem = EXCLUDED.origem,
      endereco_chave = EXCLUDED.endereco_chave, tentativas = EXCLUDED.tentativas, tentar_apos = EXCLUDED.tentar_apos, localizado_em = EXCLUDED.localizado_em, atualizado_em = NOW()
     WHERE locais_compromisso.origem IS DISTINCT FROM 'MANUAL' OR locais_compromisso.status <> 'OK'`);
  if (!c.temEndereco) { await guardar('SEM_LOCALIZACAO', null, null, null, l.tentativas, null); return reler(db, c); }
  const cfg = await linhaConfig(db, c.lojaId);
  let r: RespGeo;
  try { r = await geocodificarComCache(db, c.lojaId, c.endereco, { cidade: cfg?.base_cidade, uf: cfg?.base_uf }); } catch { r = { falha: 'indisponivel' }; }
  if ('achou' in r) await guardar('OK', r.achou.lat, r.achou.lon, r.achou.origem, 0, null);
  else if (r.falha === 'nao_achou') await guardar('SEM_LOCALIZACAO', null, null, null, l.tentativas + 1, null);
  else {
    const n = l.tentativas + 1;
    await guardar('PENDENTE', null, null, null, n, new Date(Date.now() + Math.min(n * 10, 360) * 60_000).toISOString());
  }
  return reler(db, c);
}

async function reler(db: Banco, c: Comp): Promise<Comp['local']> {
  const [n] = await carregarCompromissos(db, { lojaId: c.lojaId, tipo: c.item.tipo, id: c.item.id });
  return n?.local ?? c.local;
}

// ------------------------------------------------------------------ distâncias por rua (cache) e tempo

export type MapaDist = Map<string, { km: number; min: number }>;
const k2 = (a: Ponto, b: Ponto) => `${chavePonto(a)}>${chavePonto(b)}`;

export async function carregarDistancias(db: Banco, lojaId: string): Promise<MapaDist> {
  const { rows } = await db.execute(sql`SELECT o_lat, o_lon, d_lat, d_lon, km, minutos FROM rotas_cache WHERE loja_id = ${lojaId}`);
  const m: MapaDist = new Map();
  for (const r of rows as { o_lat: number; o_lon: number; d_lat: number; d_lon: number; km: string; minutos: string }[]) m.set(`${r.o_lat},${r.o_lon}>${r.d_lat},${r.d_lon}`, { km: Number(r.km), min: Number(r.minutos) });
  return m;
}
export const distDoMapa = (m: MapaDist): Dist => (a, b) => (chavePonto(a) === chavePonto(b) ? { km: 0, min: 0 } : m.get(k2(a, b)));

async function guardarTrecho(db: Banco, lojaId: string, a: Ponto, b: Ponto, km: number, min: number) {
  const r = (p: Ponto) => [Math.round(p.lat * 1e5), Math.round(p.lon * 1e5)] as const;
  const [oa, oo] = r(a), [da, dd] = r(b);
  await db.execute(sql`INSERT INTO rotas_cache (loja_id, o_lat, o_lon, d_lat, d_lon, km, minutos) VALUES (${lojaId}, ${oa}, ${oo}, ${da}, ${dd}, ${km.toFixed(2)}, ${min.toFixed(1)})
    ON CONFLICT (loja_id, o_lat, o_lon, d_lat, d_lon) DO UPDATE SET km = EXCLUDED.km, minutos = EXCLUDED.minutos, consultado_em = NOW()`);
}

/** Consulta o OSRM (uma matriz) e guarda todos os trechos. Devolve false se o provedor não respondeu. */
async function preencherDistancias(db: Banco, lojaId: string, pontos: Ponto[], mapa: MapaDist): Promise<boolean> {
  const unicos = [...new Map(pontos.map((p) => [chavePonto(p), p])).values()].slice(0, 24);
  if (unicos.length < 2) return true;
  const m = await provedor().matriz(unicos);
  if (!m) return false;
  for (let i = 0; i < unicos.length; i++) {
    for (let j = 0; j < unicos.length; j++) {
      if (i === j) continue;
      const km = m.km[i]![j]!, min = m.min[i]![j]!;
      mapa.set(k2(unicos[i]!, unicos[j]!), { km, min });
      await guardarTrecho(db, lojaId, unicos[i]!, unicos[j]!, km, min);
    }
  }
  return true;
}

// ------------------------------------------------------------------ sugestões

const agoraSP = (agora: Date) => {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(agora).split(':').map(Number);
  return (p[0]! % 24) * 60 + p[1]!;
};
const somarDias = (dia: string, n: number) => { const d = new Date(`${dia}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

export type Sugestao = {
  chave: string; assinatura: string;
  mover: { tipo: Tipo; id: string; nomeTipo: string; rotulo: string; dia: string; de: string; ate: string; endereco: string; periodo: Periodo | null };
  para: { tipo: Tipo; id: string; nomeTipo: string; rotulo: string; dia: string; de: string; ate: string; endereco: string; periodo: Periodo | null };
  novo: { dia: string; de: string; ate: string; bloco: boolean; periodo: Periodo | null };
  antes: { km: number; min: number }; depois: { km: number; min: number };
  economia: { km: number; min: number; reais: number | null };
  entreKm: number; aproximada: boolean; estimado: true;
};

export type ResultadoSugestoes = { semBase: boolean; baseSemLocalizacao: boolean; sugestoes: Sugestao[]; pendentes: number; semLocalizacao: number };

function paraSugestao(p: Proposta, cfg: ConfigLogistica): Sugestao {
  const itemInfo = (i: Item) => ({ tipo: i.tipo, id: i.id, nomeTipo: NOME_TIPO[i.tipo], rotulo: i.rotulo, dia: i.dia, de: hhmm(i.ini), ate: hhmm(i.fim), endereco: i.endereco, periodo: i.periodo });
  const reais = cfg.consumoKmL && cfg.precoCombustivel ? Math.round((p.economia.km / cfg.consumoKmL) * cfg.precoCombustivel * 100) / 100 : null;
  const r1 = (n: number) => Math.round(n * 10) / 10;
  return {
    chave: chavePar(p.mover.chave, p.para.chave), assinatura: assinaturaPar(p.mover, p.para),
    mover: itemInfo(p.mover), para: itemInfo(p.para),
    novo: { dia: p.dia, de: hhmm(p.ini), ate: hhmm(p.fim), bloco: p.mover.bloco, periodo: p.mover.periodo },
    antes: { km: r1(p.antes.km), min: Math.round(p.antes.min) }, depois: { km: r1(p.depois.km), min: Math.round(p.depois.min) },
    economia: { km: r1(p.economia.km), min: Math.round(p.economia.min), reais }, entreKm: r1(p.entreKm), aproximada: p.aproximada, estimado: true,
  };
}
export const assinaturaPar = (a: Item, b: Item) => [a, b].sort((x, y) => (x.chave < y.chave ? -1 : 1)).map((i) => i.assinatura).join('#');

export type OpcoesSugestoes = {
  lojaId: string; de?: string; ate?: string; foco?: string;
  /** PROVEDOR = pode consultar o OSRM para distâncias que faltam (ação do usuário ou fila lenta). CACHE = só o que já está guardado. */
  modo: 'CACHE' | 'PROVEDOR'; agora?: Date; maxConsultas?: number;
};

export async function gerarSugestoes(db: Banco, o: OpcoesSugestoes): Promise<ResultadoSugestoes> {
  const agora = o.agora ?? new Date();
  const cfgLog = await lerConfig(db, o.lojaId);
  const vazio: ResultadoSugestoes = { semBase: !cfgLog.base, baseSemLocalizacao: false, sugestoes: [], pendentes: 0, semLocalizacao: 0 };
  const b = cfgLog.base;
  if (!b) return vazio;
  if (b.status !== 'OK' || b.lat === null || b.lon === null) return { ...vazio, baseSemLocalizacao: true };
  const base: Ponto = { lat: b.lat, lon: b.lon };
  const cfg: Config = { raioKm: cfgLog.raioKm, economiaMinKm: cfgLog.economiaMinKm, economiaMinMin: cfgLog.economiaMinMin };
  const hoje = hojeLoja(agora), agoraMin = agoraSP(agora);
  const limite = somarDias(hoje, 30);
  const comps = (await carregarCompromissos(db, { lojaId: o.lojaId, de: hoje, ate: limite, soPresidente: true })).filter((c) => c.item.responsavelId);
  const semLocalizacao = comps.filter((c) => c.item.cat !== 'REUNIAO' && !c.item.ponto).length;
  const itens = comps.map((c) => c.item);
  const porResp = new Map<string, Item[]>();
  for (const i of itens) porResp.set(i.responsavelId, [...(porResp.get(i.responsavelId) ?? []), i]);
  const { rows: rec } = await db.execute(sql`SELECT chave, assinatura FROM agrupamentos_recusados WHERE loja_id = ${o.lojaId}`);
  const recusados = new Map((rec as { chave: string; assinatura: string }[]).map((r) => [r.chave, r.assinatura]));
  const mapa = await carregarDistancias(db, o.lojaId);
  const dist = distDoMapa(mapa);
  const naSemana = (i: Item) => (!o.de || i.dia >= o.de) && (!o.ate || i.dia <= o.ate);

  const sugestoes: Sugestao[] = [];
  let pendentes = 0, consultas = 0;
  const maxConsultas = o.maxConsultas ?? 3;
  for (const lista of porResp.values()) {
    const ctx: Contexto = { base, cfg, dist, hoje, agoraMin, doDia: (dia) => lista.filter((i) => i.dia === dia) };
    for (let x = 0; x < lista.length; x++) {
      for (let y = x + 1; y < lista.length; y++) {
        const a = lista[x]!, c = lista[y]!;
        if (a.cat === 'REUNIAO' || c.cat === 'REUNIAO' || a.dia === c.dia || !a.ponto || !c.ponto) continue;
        if (o.foco ? a.chave !== o.foco && c.chave !== o.foco : !(naSemana(a) || naSemana(c))) continue;
        if (haversineKm(a.ponto, c.ponto) > cfg.raioKm) continue; // a rua nunca é menor que a linha reta
        if (recusados.get(chavePar(a.chave, c.chave)) === assinaturaPar(a, c)) continue;
        let r = melhorProposta(a, c, ctx);
        if (r.motivo === 'DISTANCIA_DESCONHECIDA') {
          if (o.modo === 'PROVEDOR' && consultas < maxConsultas) {
            consultas++;
            const pts = [base, ...ctx.doDia(a.dia).concat(ctx.doDia(c.dia)).flatMap((i) => (i.ponto ? [i.ponto] : [])), a.ponto, c.ponto];
            if (await preencherDistancias(db, o.lojaId, pts, mapa)) r = melhorProposta(a, c, ctx);
          }
          if (r.motivo === 'DISTANCIA_DESCONHECIDA') { pendentes++; continue; }
        }
        if (r.proposta) sugestoes.push(paraSugestao(r.proposta, cfgLog));
      }
    }
  }
  sugestoes.sort((p, q) => q.economia.km - p.economia.km || q.economia.min - p.economia.min);
  return { semBase: false, baseSemLocalizacao: false, sugestoes, pendentes, semLocalizacao };
}

/** Sugestões para UM compromisso recém-criado/editado: localiza o ponto dele agora (ação do usuário) e consulta o que faltar. */
export async function sugestoesDoCompromisso(db: Banco, u: UsuarioSessao, tipo: Tipo, id: string, agora = new Date()): Promise<ResultadoSugestoes & { local: Comp['local'] | null }> {
  exigirPresidente(u);
  const [c] = await carregarCompromissos(db, { lojaId: u.lojaId, tipo, id });
  if (!c) throw new ErroLogistica('Compromisso não encontrado.', 404);
  let local: Comp['local'] | null = null;
  try { local = await localizar(db, c); } catch { local = null; }
  const r = await gerarSugestoes(db, { lojaId: u.lojaId, foco: c.item.chave, modo: 'PROVEDOR', agora });
  return { ...r, local };
}

export async function recusarPar(db: Banco, u: UsuarioSessao, a: { tipo: Tipo; id: string }, b: { tipo: Tipo; id: string }): Promise<void> {
  exigirPresidente(u);
  const [ca] = await carregarCompromissos(db, { lojaId: u.lojaId, tipo: a.tipo, id: a.id });
  const [cb] = await carregarCompromissos(db, { lojaId: u.lojaId, tipo: b.tipo, id: b.id });
  if (!ca || !cb) throw new ErroLogistica('Compromisso não encontrado.', 404);
  await db.execute(sql`INSERT INTO agrupamentos_recusados (loja_id, chave, assinatura, recusado_por_id) VALUES (${u.lojaId}, ${chavePar(ca.item.chave, cb.item.chave)}, ${assinaturaPar(ca.item, cb.item)}, ${u.id})
    ON CONFLICT (loja_id, chave) DO UPDATE SET assinatura = EXCLUDED.assinatura, recusado_em = NOW(), recusado_por_id = EXCLUDED.recusado_por_id`);
}

// ------------------------------------------------------------------ aceitar: revalidar e só gravar com confirmação

export type EntradaRemarcar = { tipo: Tipo; id: string; dia: string; hora?: string | null; periodo?: Periodo | null; confirmar: boolean };
export type ResultadoRemarcar = { ok: boolean; gravado: boolean; problemas: Problema[]; novo: { dia: string; de: string; ate: string } };

const horaParaMin = (h: string) => { const [a, b] = h.split(':').map(Number); return a! * 60 + b!; };

/** Confere conflito, intervalo de 2h30 e visita antes da instalação para o novo dia/horário. Só grava com `confirmar` verdadeiro e sem problemas. */
export async function remarcarComConfirmacao(db: Banco, u: UsuarioSessao, e: EntradaRemarcar, agora = new Date()): Promise<ResultadoRemarcar> {
  exigirPresidente(u);
  if (e.tipo === 'REUNIAO') throw new ErroLogistica('Reunião não entra na logística por proximidade.');
  const [c] = await carregarCompromissos(db, { lojaId: u.lojaId, tipo: e.tipo, id: e.id, soPresidente: true });
  if (!c) throw new ErroLogistica('Compromisso não encontrado ou não é seu.', 404);
  const it = c.item;
  const dur = it.fim - it.ini;
  // Bloco de período mantém o período inteiro; com hora, mantém a duração.
  const usaPeriodo = it.bloco;
  if (!usaPeriodo && !e.hora) throw new ErroLogistica('Informe o horário.');
  const ini = usaPeriodo ? it.ini : horaParaMin(e.hora!);
  const novo: Item = { ...it, dia: e.dia, ini, fim: ini + dur };
  const hoje = hojeLoja(agora);
  const lista: Problema[] = [];
  if (e.dia < hoje || (e.dia === hoje && ini < agoraSP(agora))) lista.push({ cod: 'SOBREPOSTO', com: it.chave, texto: 'Esse dia/horário já passou.' });
  const doDia = (await carregarCompromissos(db, { lojaId: u.lojaId, de: e.dia, ate: e.dia, responsavelId: it.responsavelId, soPresidente: true })).map((x) => x.item);
  lista.push(...problemas(novo, doDia));
  const res: ResultadoRemarcar = { ok: lista.length === 0, gravado: false, problemas: lista, novo: { dia: e.dia, de: hhmm(novo.ini), ate: hhmm(novo.fim) } };
  if (!res.ok || !e.confirmar) return res;
  await aplicarRemarcacao(db, u, e, novo);
  return { ...res, gravado: true };
}

async function aplicarRemarcacao(db: Banco, u: UsuarioSessao, e: EntradaRemarcar, novo: Item) {
  const hora = hhmm(novo.ini);
  const { rows: t } = await db.execute(sql`SELECT ((${e.dia}::date + ${hora}::time) AT TIME ZONE ${TZ}) AS iso`);
  const iso = new Date((t[0] as { iso: Date }).iso).toISOString();
  if (e.tipo === 'MEDICAO') {
    const { remarcarMedicao } = await import('../medicoes/servico.js');
    const { rows } = await db.execute(sql`SELECT duracao_horas::text AS d, observacoes AS o, tecnico_id AS r FROM medicoes WHERE id = ${e.id} AND loja_id = ${u.lojaId}`);
    const m = rows[0] as { d: string | null; o: string | null; r: string | null };
    await remarcarMedicao(db, u, e.id, { dataAgendada: iso, duracaoHoras: m.d, observacoes: m.o, responsavelId: m.r });
  } else if (e.tipo === 'INSTALACAO') {
    const { agendarInstalacao } = await import('../pedidos/servico.js');
    const { rows } = await db.execute(sql`SELECT instalador_fornecedor_id AS i, instalacao_duracao_horas::text AS d FROM pedidos WHERE id = ${e.id} AND loja_id = ${u.lojaId}`);
    const p = rows[0] as { i: string | null; d: string | null };
    if (!p.i) throw new ErroLogistica('Pedido sem instalador cadastrado: remarque pelo Pedido.', 409);
    await agendarInstalacao(db, u, e.id, { data: iso, instaladorId: p.i, duracaoHoras: p.d });
  } else if (e.tipo === 'TERCEIRIZADO') {
    // Hora digitada muda a hora; só período mantém o período e muda o dia.
    if (novo.bloco) await db.execute(sql`UPDATE servicos_terceirizados SET data_servico = ${e.dia}::date, atualizado_por_id = ${u.id}, atualizado_em = NOW() WHERE id = ${e.id} AND loja_id = ${u.lojaId} AND status = 'A_RECEBER'`);
    else await db.execute(sql`UPDATE servicos_terceirizados SET data_servico = ${e.dia}::date, hora_inicio = ${hora}::time, atualizado_por_id = ${u.id}, atualizado_em = NOW() WHERE id = ${e.id} AND loja_id = ${u.lojaId} AND status = 'A_RECEBER'`);
  }
}

// ------------------------------------------------------------------ rota do dia (mapa)

export type ParadaRota = {
  tipo: Tipo; id: string; nomeTipo: string; rotulo: string; endereco: string; de: string; ate: string; bloco: boolean;
  lat: number | null; lon: number | null; origem: string | null; aproximada: boolean; semLocalizacao: boolean;
  /** Deslocamento ESTIMADO (sem trânsito) desde a parada anterior (ou da base). */
  trechoKm: number | null; trechoMin: number | null;
};
export type RotaDoDia = {
  dia: string; base: { lat: number; lon: number; endereco: string } | null; semBase: boolean; baseSemLocalizacao: boolean; paradas: ParadaRota[];
  volta: { km: number; min: number } | null; total: { km: number; min: number; reais: number | null } | null; tracado: [number, number][] | null;
  estimado: true; combustivel: { consumoKmL: number; preco: number; atualizadoEm: string | null } | null;
};

export async function rotaDoDia(db: Banco, u: UsuarioSessao, dia: string, responsavelId?: string | null): Promise<RotaDoDia> {
  exigirPresidente(u);
  return rotaDoDiaDe(db, u.lojaId, responsavelId ?? u.id, dia);
}

/** Mesma rota da tela, sem a checagem de perfil: quem chama decide quem pode ver (a API da Gabrielly só devolve distâncias, nunca a base). */
export async function rotaDoDiaDe(db: Banco, lojaId: string, responsavelId: string, dia: string): Promise<RotaDoDia> {
  const u = { lojaId };
  const cfg = await lerConfig(db, u.lojaId);
  const comps = (await carregarCompromissos(db, { lojaId: u.lojaId, de: dia, ate: dia, responsavelId, soPresidente: true })).filter((c) => c.item.responsavelId);
  for (const c of comps) { try { await localizar(db, c); } catch { /* sem provedor: segue sem ponto */ } }
  const depois = (await carregarCompromissos(db, { lojaId: u.lojaId, de: dia, ate: dia, responsavelId, soPresidente: true })).filter((c) => c.item.responsavelId);
  const b = cfg.base;
  const baseOk = !!b && b.status === 'OK' && b.lat !== null && b.lon !== null;
  const base = baseOk ? { lat: b!.lat!, lon: b!.lon!, endereco: textoEndereco(b!) } : null;
  const paradas: ParadaRota[] = depois.map((c) => ({
    tipo: c.item.tipo, id: c.item.id, nomeTipo: NOME_TIPO[c.item.tipo], rotulo: c.item.rotulo, endereco: c.item.endereco, de: hhmm(c.item.ini), ate: hhmm(c.item.fim), bloco: c.item.bloco,
    lat: c.item.ponto?.lat ?? null, lon: c.item.ponto?.lon ?? null, origem: c.local.origem, aproximada: c.item.aproximado, semLocalizacao: !c.item.ponto, trechoKm: null, trechoMin: null,
  }));
  const comPonto = paradas.filter((p) => p.lat !== null);
  const combustivel = cfg.consumoKmL && cfg.precoCombustivel ? { consumoKmL: cfg.consumoKmL, preco: cfg.precoCombustivel, atualizadoEm: cfg.precoAtualizadoEm } : null;
  const res: RotaDoDia = { dia, base, semBase: !b, baseSemLocalizacao: !!b && !baseOk, paradas, volta: null, total: null, tracado: null, estimado: true, combustivel };
  if (!base || !comPonto.length) return res;
  const seq: Ponto[] = [base, ...comPonto.map((p) => ({ lat: p.lat!, lon: p.lon! })), base];
  const mapa = await carregarDistancias(db, u.lojaId);
  const dist = distDoMapa(mapa);
  let trechos: { km: number; min: number }[] | null = null;
  const r = await provedor().rota(seq).catch(() => null);
  if (r && r.trechos.length === seq.length - 1) {
    trechos = r.trechos; res.tracado = r.tracado;
    for (let i = 0; i < trechos.length; i++) await guardarTrecho(db, u.lojaId, seq[i]!, seq[i + 1]!, trechos[i]!.km, trechos[i]!.min);
  } else {
    // Provedor fora do ar: usa o que já estava guardado, se tudo estiver.
    const t = seq.slice(0, -1).map((p, i) => dist(p, seq[i + 1]!));
    if (t.every((x) => x)) trechos = t as { km: number; min: number }[];
  }
  if (!trechos) return res;
  comPonto.forEach((p, i) => { p.trechoKm = Math.round(trechos![i]!.km * 10) / 10; p.trechoMin = Math.round(trechos![i]!.min); });
  const ultimo = trechos[trechos.length - 1]!;
  res.volta = { km: Math.round(ultimo.km * 10) / 10, min: Math.round(ultimo.min) };
  const km = trechos.reduce((s, t) => s + t.km, 0), min = trechos.reduce((s, t) => s + t.min, 0);
  res.total = { km: Math.round(km * 10) / 10, min: Math.round(min), reais: combustivel ? Math.round((km / combustivel.consumoKmL) * combustivel.preco * 100) / 100 : null };
  return res;
}

// ------------------------------------------------------------------ endereço e pino de cada compromisso

export type EntradaLocal = { cep?: string | null; logradouro?: string | null; numero?: string | null; bairro?: string | null; cidade?: string | null; uf?: string | null };
export type LocalDoCompromisso = {
  tipo: Tipo; id: string; proprio: boolean; endereco: Endereco; texto: string; cadastro: Endereco; textoCadastro: string; temEndereco: boolean;
  situacao: 'OK' | 'PENDENTE' | 'SEM_LOCALIZACAO'; origem: 'CEP' | 'ENDERECO' | 'MANUAL' | null; precisao: string;
  /** Só o Presidente vê as coordenadas e ajusta o pino. */
  ponto: { lat: number; lon: number } | null; podeAjustarPino: boolean;
};

const PRECISAO = { CEP: 'Aproximada (pelo CEP: pode ser o centro da rua ou do bairro)', ENDERECO: 'Pelo endereço completo', MANUAL: 'Ajustada à mão no mapa' } as const;

function podeEditarLocal(u: UsuarioSessao, c: Comp): boolean {
  if (c.lojaId !== u.lojaId) return false;
  if (c.item.tipo === 'TERCEIRIZADO') return ehPresidente(u) || pode(u, 'terceirizados.gerenciar');
  return ehPresidente(u) || pode(u, 'medicoes.todas') || c.item.responsavelId === u.id || c.criadorId === u.id;
}

async function carregarEditavel(db: Banco, u: UsuarioSessao, tipo: Tipo, id: string): Promise<Comp> {
  const [c] = await carregarCompromissos(db, { lojaId: u.lojaId, tipo, id });
  if (!c || !podeEditarLocal(u, c)) throw new ErroLogistica('Compromisso não encontrado.', 404);
  return c;
}

function descrever(u: UsuarioSessao, c: Comp): LocalDoCompromisso {
  const l = c.local;
  const valido = l.status === 'OK' && (l.origem === 'MANUAL' || l.enderecoChave === c.chaveEndereco);
  const situacao = !c.temEndereco ? 'SEM_LOCALIZACAO' : valido ? 'OK' : l.status === 'SEM_LOCALIZACAO' && l.enderecoChave === c.chaveEndereco ? 'SEM_LOCALIZACAO' : 'PENDENTE';
  return {
    tipo: c.item.tipo, id: c.item.id, proprio: l.proprio, endereco: c.endereco, texto: textoEndereco(c.endereco), cadastro: c.cadastro, textoCadastro: textoEndereco(c.cadastro), temEndereco: c.temEndereco,
    situacao, origem: valido ? l.origem : null, precisao: valido && l.origem ? PRECISAO[l.origem] : situacao === 'SEM_LOCALIZACAO' ? 'Sem localização' : 'Ainda não localizado',
    ponto: ehPresidente(u) && valido && l.lat !== null && l.lon !== null ? { lat: l.lat, lon: l.lon } : null, podeAjustarPino: ehPresidente(u),
  };
}

export async function lerLocal(db: Banco, u: UsuarioSessao, tipo: Tipo, id: string): Promise<LocalDoCompromisso> {
  return descrever(u, await carregarEditavel(db, u, tipo, id));
}

/** Endereço próprio do compromisso (`entrada`) ou volta ao do cadastro (`null`). Não altera o cadastro do cliente. */
export async function salvarLocal(db: Banco, u: UsuarioSessao, tipo: Tipo, id: string, entrada: EntradaLocal | null): Promise<LocalDoCompromisso> {
  const c = await carregarEditavel(db, u, tipo, id);
  if (entrada === null) {
    await db.execute(sql`DELETE FROM locais_compromisso WHERE tipo = ${tipo} AND compromisso_id = ${id}::uuid AND loja_id = ${u.lojaId}`);
  } else {
    const e: Endereco = { cep: vazio(entrada.cep), logradouro: vazio(entrada.logradouro), numero: vazio(entrada.numero), bairro: vazio(entrada.bairro), cidade: vazio(entrada.cidade), uf: vazio(entrada.uf)?.toUpperCase() ?? null };
    if (!temEnderecoUtil(e)) throw new ErroLogistica('Informe o CEP ou a rua do endereço deste compromisso.');
    // Trocou o endereço: o ponto antigo (inclusive ajuste manual) deixa de valer e é calculado de novo.
    await db.execute(sql`INSERT INTO locais_compromisso (loja_id, tipo, compromisso_id, proprio, cep, logradouro, numero, bairro, cidade, uf, status)
      VALUES (${u.lojaId}, ${tipo}, ${id}::uuid, true, ${e.cep}, ${e.logradouro}, ${e.numero}, ${e.bairro}, ${e.cidade}, ${e.uf}, 'PENDENTE')
      ON CONFLICT (tipo, compromisso_id) DO UPDATE SET proprio = true, cep = EXCLUDED.cep, logradouro = EXCLUDED.logradouro, numero = EXCLUDED.numero, bairro = EXCLUDED.bairro,
        cidade = EXCLUDED.cidade, uf = EXCLUDED.uf, lat = NULL, lon = NULL, origem = NULL, status = 'PENDENTE', endereco_chave = NULL, tentativas = 0, tentar_apos = NULL, atualizado_em = NOW()`);
  }
  const [n] = await carregarCompromissos(db, { lojaId: u.lojaId, tipo, id });
  if (n) { try { await localizar(db, n, true); } catch { /* sem provedor: fica "sem localização" e tenta depois */ } }
  void c;
  return lerLocal(db, u, tipo, id);
}

/** Pino ajustado à mão no mapa (só o Presidente): manda sobre o automático e nunca é sobrescrito. `null` volta ao automático. */
export async function ajustarPino(db: Banco, u: UsuarioSessao, tipo: Tipo, id: string, pino: Ponto | null): Promise<LocalDoCompromisso> {
  exigirPresidente(u);
  const c = await carregarEditavel(db, u, tipo, id);
  if (pino) {
    validarPino(pino);
    await db.execute(sql`INSERT INTO locais_compromisso (loja_id, tipo, compromisso_id, status, lat, lon, origem, endereco_chave, localizado_em)
      VALUES (${u.lojaId}, ${tipo}, ${id}::uuid, 'OK', ${pino.lat}, ${pino.lon}, 'MANUAL', ${c.chaveEndereco}, NOW())
      ON CONFLICT (tipo, compromisso_id) DO UPDATE SET status = 'OK', lat = EXCLUDED.lat, lon = EXCLUDED.lon, origem = 'MANUAL', endereco_chave = EXCLUDED.endereco_chave, localizado_em = NOW(), atualizado_em = NOW()`);
  } else {
    await db.execute(sql`UPDATE locais_compromisso SET status = 'PENDENTE', lat = NULL, lon = NULL, origem = NULL, endereco_chave = NULL, tentativas = 0, tentar_apos = NULL, atualizado_em = NOW()
      WHERE tipo = ${tipo} AND compromisso_id = ${id}::uuid AND loja_id = ${u.lojaId} AND origem = 'MANUAL'`);
    const [n] = await carregarCompromissos(db, { lojaId: u.lojaId, tipo, id });
    if (n) { try { await localizar(db, n, true); } catch { /* idem */ } }
  }
  return lerLocal(db, u, tipo, id);
}

/** Estado de localização dos compromissos da semana, para a Agenda (sem consultar provedor). Só o Presidente. */
export async function situacaoDaSemana(db: Banco, u: UsuarioSessao, de: string, ate: string) {
  exigirPresidente(u);
  const comps = await carregarCompromissos(db, { lojaId: u.lojaId, de, ate, soPresidente: true });
  return comps.filter((c) => c.item.cat !== 'REUNIAO').map((c) => ({ chave: c.item.chave, tipo: c.item.tipo, id: c.item.id, semLocalizacao: !c.item.ponto, aproximada: c.item.aproximado }));
}

// ------------------------------------------------------------------ fila lenta (um por vez)

const ultimaBusca = new Map<string, number>();

/**
 * Um passo da fila lenta (a cada ~30 s): localiza UM compromisso futuro ainda sem ponto; sem pendência, busca as distâncias que faltam
 * (uma empresa por vez, no máximo a cada 10 min). Nada de consulta em massa ao abrir telas.
 */
export async function passoDaFila(db: Banco, agora = new Date()): Promise<'localizou' | 'distancias' | 'nada'> {
  const hoje = hojeLoja(agora);
  const comps = await carregarCompromissos(db, { de: hoje, ate: somarDias(hoje, 30), soPresidente: true });
  const pend = comps.find((c) => c.item.cat !== 'REUNIAO' || c.temEndereco ? precisaLocalizar(c, agora) : false);
  if (pend) { await localizar(db, pend); return 'localizou'; }
  const { rows } = await db.execute(sql`SELECT loja_id FROM logistica_config WHERE base_status = 'OK'`);
  for (const r of rows as { loja_id: string }[]) {
    if ((ultimaBusca.get(r.loja_id) ?? 0) > agora.getTime() - 10 * 60_000) continue;
    ultimaBusca.set(r.loja_id, agora.getTime());
    const antes = await gerarSugestoes(db, { lojaId: r.loja_id, modo: 'CACHE', agora });
    if (antes.pendentes > 0) { await gerarSugestoes(db, { lojaId: r.loja_id, modo: 'PROVEDOR', agora, maxConsultas: 1 }); return 'distancias'; }
  }
  return 'nada';
}

function precisaLocalizar(c: Comp, agora: Date): boolean {
  const l = c.local;
  if (l.origem === 'MANUAL' && l.status === 'OK') return false;
  if (!l.existe) return true;
  if (l.enderecoChave !== c.chaveEndereco) return true;
  return l.status === 'PENDENTE' && (!l.tentarApos || new Date(l.tentarApos) <= agora);
}

export function agendarFilaLogistica(opts: { db: Banco; log: { info: (m: string) => void; error: (m: unknown) => void } }): void {
  let rodando = false;
  const rodar = () => {
    if (rodando) return;
    rodando = true;
    passoDaFila(opts.db).catch((e) => opts.log.error(e)).finally(() => { rodando = false; });
  };
  setTimeout(rodar, 90_000).unref();
  setInterval(rodar, 30_000).unref();
}
