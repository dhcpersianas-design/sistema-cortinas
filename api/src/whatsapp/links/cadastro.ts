import { sql } from 'drizzle-orm';
import type { Banco } from '../../db/conexao.js';
import type { Exec } from '../../financeiro/servico.js';
import { hojeLoja } from '../../pedidos/dias-uteis.js';
import type { ConfigWhatsapp } from '../../config.js';
import { ErroWa, lerConfigPainel, registrarAcao } from '../servico.js';
import { nomeDaChave, TODAS_CHAVES, type ChaveLink } from './chaves.js';
import { conferirEregistrar, conferirInstagram, type AmbienteLink, type ResultadoConferencia } from './conferir.js';
import {
  conferenciaVazia, erroAtivacao, erroEstadoAtivo, MOMENTOS, type ConferenciaLink, type EnvioRegistrado, type EstadoLinks, type LinkSite, type Momento,
} from './montar.js';
import { campoOficialDe, validarDominio, validarUrlLink, type ContextoValidacao } from './validar.js';

/**
 * Cadastro dos links do site por empresa (Gabriel, 19/12/2026): leitura, edição com validação e regras de ativação, teste agora e relatório.
 * Tudo filtrado por loja_id. O que as rotas do painel (só Presidente) e o robô usam.
 */
export const ESTADOS: readonly EstadoLinks[] = ['DESLIGADO', 'TESTE', 'ATIVO'];

async function linhas<T>(db: Exec, q: ReturnType<typeof sql>): Promise<T[]> {
  return (await db.execute(q)).rows as T[];
}

const iso = (d: unknown): string | null => (d ? new Date(d as string | Date).toISOString() : null);

/** Cria as linhas que faltarem para a empresa (loja nova) e a configuração do WhatsApp. */
export async function garantirLinks(db: Exec, lojaId: string): Promise<void> {
  await lerConfigPainel(db, lojaId);
  const valores = sql.join(TODAS_CHAVES.map((c) => sql`(${lojaId}::uuid, ${c})`), sql`, `);
  await db.execute(sql`INSERT INTO wa_links_site (loja_id, chave) VALUES ${valores} ON CONFLICT (loja_id, chave) DO NOTHING`);
}

export interface ConfigLinks { estado: EstadoLinks; dominioOficial: string | null; dominioTeste: string | null; instagramEmpresa: string | null }

export async function lerConfigLinks(db: Exec, lojaId: string): Promise<ConfigLinks> {
  await lerConfigPainel(db, lojaId);
  const [c] = await linhas<ConfigLinks>(db, sql`
    SELECT c.links_estado AS estado, c.links_dominio_oficial AS "dominioOficial", c.links_dominio_teste AS "dominioTeste", l.instagram AS "instagramEmpresa"
      FROM wa_config c JOIN lojas l ON l.id = c.loja_id WHERE c.loja_id = ${lojaId}`);
  return c!;
}

export type LinkCadastro = LinkSite & { atualizadoPor: string | null; atualizadoEm: string };

type Linha = Record<string, unknown>;
const conf = (r: Linha, p: 'of' | 'te'): ConferenciaLink => ({
  conferidoEm: iso(r[`${p}Em`]), ok: (r[`${p}Ok`] as boolean | null) ?? null, previaOk: (r[`${p}Previa`] as boolean | null) ?? null, erro: (r[`${p}Erro`] as string | null) ?? null,
  imagem: (r[`${p}Imagem`] as string | null) ?? null, titulo: (r[`${p}Titulo`] as string | null) ?? null, falhas: Number(r[`${p}Falhas`] ?? 0), foraCirculacao: !!r[`${p}Fora`],
});

/** Lê o cadastro da empresa (já com as 22 chaves, na ordem da tela). */
export async function lerLinks(db: Exec, lojaId: string): Promise<LinkCadastro[]> {
  await garantirLinks(db, lojaId);
  const rows = await linhas<Linha>(db, sql`
    SELECT s.chave, s.url_oficial AS "urlOficial", s.url_teste AS "urlTeste", s.ativo_oficial AS "ativoOficial", s.ativo_teste AS "ativoTeste", s.fotos_reais AS "fotosReais",
           s.of_conferido_em AS "ofEm", s.of_ok AS "ofOk", s.of_previa_ok AS "ofPrevia", s.of_erro AS "ofErro", s.of_imagem AS "ofImagem", s.of_titulo AS "ofTitulo", s.of_falhas AS "ofFalhas", s.of_fora_circulacao AS "ofFora",
           s.te_conferido_em AS "teEm", s.te_ok AS "teOk", s.te_previa_ok AS "tePrevia", s.te_erro AS "teErro", s.te_imagem AS "teImagem", s.te_titulo AS "teTitulo", s.te_falhas AS "teFalhas", s.te_fora_circulacao AS "teFora",
           u.nome AS "atualizadoPor", s.atualizado_em AS "atualizadoEm"
      FROM wa_links_site s LEFT JOIN usuarios u ON u.id = s.atualizado_por WHERE s.loja_id = ${lojaId}`);
  const porChave = new Map(rows.map((r) => [r.chave as string, r] as const));
  return TODAS_CHAVES.flatMap((chave) => {
    const r = porChave.get(chave);
    if (!r) return [];
    return [{
      lojaId, chave, urlOficial: (r.urlOficial as string | null) ?? null, urlTeste: (r.urlTeste as string | null) ?? null,
      ativoOficial: !!r.ativoOficial, ativoTeste: !!r.ativoTeste, fotosReais: !!r.fotosReais, of: conf(r, 'of'), te: conf(r, 'te'),
      atualizadoPor: (r.atualizadoPor as string | null) ?? null, atualizadoEm: iso(r.atualizadoEm)!,
    }];
  });
}

const ctxDe = (c: ConfigLinks): ContextoValidacao => ({ dominioOficial: c.dominioOficial, dominioTeste: c.dominioTeste, instagramEmpresa: c.instagramEmpresa });

// ───────────────────────── configuração (estado e domínios) ─────────────────────────

export async function salvarConfigLinks(
  db: Banco, lojaId: string, usuarioId: string, a: { estado?: EstadoLinks; dominioOficial?: string | null; dominioTeste?: string | null },
): Promise<ConfigLinks> {
  await garantirLinks(db, lojaId);
  const atual = await lerConfigLinks(db, lojaId);
  const dom = (v: string | null | undefined, anterior: string | null, nome: string): string | null => {
    if (v === undefined) return anterior;
    if (v === null || !v.trim()) return null;
    const r = validarDominio(v);
    if (!r.ok) throw new ErroWa(`${nome}: ${r.erro}`);
    return r.dominio;
  };
  const dominioOficial = dom(a.dominioOficial, atual.dominioOficial, 'Domínio oficial');
  const dominioTeste = dom(a.dominioTeste, atual.dominioTeste, 'Domínio de teste');
  if (dominioOficial && dominioTeste && dominioOficial === dominioTeste) throw new ErroWa('O domínio de teste precisa ser diferente do oficial.');
  const estado = a.estado ?? atual.estado;
  if (!ESTADOS.includes(estado)) throw new ErroWa('Estado inválido.');
  if (estado === 'ATIVO') {
    const site = (await lerLinks(db, lojaId)).find((l) => l.chave === 'SITE');
    const erro = erroEstadoAtivo(dominioOficial, site);
    if (erro) throw new ErroWa(erro, 409);
  }
  await db.execute(sql`UPDATE wa_config SET links_estado = ${estado}, links_dominio_oficial = ${dominioOficial}, links_dominio_teste = ${dominioTeste},
      atualizado_em = NOW(), atualizado_por = ${usuarioId} WHERE loja_id = ${lojaId}`);
  await registrarAcao(db, { lojaId, tipo: 'LINKS_CONFIG', usuarioId, detalhe: { estado, estadoAnterior: atual.estado, dominioMudou: dominioOficial !== atual.dominioOficial || dominioTeste !== atual.dominioTeste } });
  return lerConfigLinks(db, lojaId);
}

// ───────────────────────── editar um link ─────────────────────────

export interface AlteracaoLink { urlOficial?: string | null; urlTeste?: string | null; fotosReais?: boolean; ativoOficial?: boolean; ativoTeste?: boolean }

/**
 * Edita um link. Regras (servidor): URL validada por campo; trocar a URL desativa aquele ambiente e limpa a conferência dele;
 * ativar oficial exige URL, fotos reais (menos Instagram) e conferência ok com prévia ok; ativar teste exige URL de teste conferida.
 * Tirar a marca de fotos reais desativa o oficial.
 */
export async function salvarLink(db: Banco, lojaId: string, usuarioId: string, chave: ChaveLink, a: AlteracaoLink): Promise<LinkCadastro> {
  await garantirLinks(db, lojaId);
  const cfg = await lerConfigLinks(db, lojaId);
  const antes = (await lerLinks(db, lojaId)).find((l) => l.chave === chave)!;
  const ctx = ctxDe(cfg);
  const mudou: string[] = [];
  const novo: LinkSite = { ...antes, of: { ...antes.of }, te: { ...antes.te } };

  const trocarUrl = (ambiente: AmbienteLink, v: string | null) => {
    const campo = ambiente === 'OFICIAL' ? campoOficialDe(chave) : 'TESTE';
    if (ambiente === 'TESTE' && chave === 'INSTAGRAM') {
      if (v === null || !v.trim()) return;
      throw new ErroWa('O Instagram usa só o endereço oficial, que vale nos dois ambientes.');
    }
    let url: string | null = null;
    if (v !== null && v.trim()) {
      const r = validarUrlLink(v, campo, ctx);
      if (!r.ok) throw new ErroWa(r.erro);
      url = r.url;
    }
    const atual = ambiente === 'OFICIAL' ? novo.urlOficial : novo.urlTeste;
    if (url === atual) return;
    if (ambiente === 'OFICIAL') { novo.urlOficial = url; novo.ativoOficial = false; novo.of = conferenciaVazia(); mudou.push('urlOficial'); }
    else { novo.urlTeste = url; novo.ativoTeste = false; novo.te = conferenciaVazia(); mudou.push('urlTeste'); }
  };
  if (a.urlOficial !== undefined) trocarUrl('OFICIAL', a.urlOficial);
  if (a.urlTeste !== undefined) trocarUrl('TESTE', a.urlTeste);
  if (a.fotosReais !== undefined && a.fotosReais !== novo.fotosReais) {
    novo.fotosReais = a.fotosReais;
    mudou.push('fotosReais');
    if (!a.fotosReais && chave !== 'INSTAGRAM') novo.ativoOficial = false;
  }
  if (a.ativoOficial !== undefined && a.ativoOficial !== novo.ativoOficial) {
    if (a.ativoOficial) {
      const e = erroAtivacao('OFICIAL', novo); if (e) throw new ErroWa(e, 409);
      // Instagram: ativa só com o endereço do perfil da empresa conferido pelo servidor (sem ler a página do Instagram, sem prévia obrigatória).
      if (chave === 'INSTAGRAM') { const r = conferirInstagram(novo.urlOficial, cfg.instagramEmpresa); if (!r.ok) throw new ErroWa(r.erro ?? 'O endereço não é o perfil da empresa.', 409); }
    }
    novo.ativoOficial = a.ativoOficial; mudou.push('ativoOficial');
  }
  if (a.ativoTeste !== undefined && a.ativoTeste !== novo.ativoTeste) {
    if (a.ativoTeste) { const e = erroAtivacao('TESTE', novo); if (e) throw new ErroWa(e, 409); }
    novo.ativoTeste = a.ativoTeste; mudou.push('ativoTeste');
  }
  if (!mudou.length) return antes;

  const limpo = (ambiente: 'of' | 'te') => sql.raw(ambiente === 'of'
    ? 'of_conferido_em = NULL, of_ok = NULL, of_previa_ok = NULL, of_erro = NULL, of_imagem = NULL, of_titulo = NULL, of_falhas = 0, of_fora_circulacao = FALSE'
    : 'te_conferido_em = NULL, te_ok = NULL, te_previa_ok = NULL, te_erro = NULL, te_imagem = NULL, te_titulo = NULL, te_falhas = 0, te_fora_circulacao = FALSE');
  await db.execute(sql`UPDATE wa_links_site SET url_oficial = ${novo.urlOficial}, url_teste = ${novo.urlTeste}, ativo_oficial = ${novo.ativoOficial}, ativo_teste = ${novo.ativoTeste},
      fotos_reais = ${novo.fotosReais}, atualizado_por = ${usuarioId}, atualizado_em = NOW()
      ${mudou.includes('urlOficial') ? sql`, ${limpo('of')}` : sql``} ${mudou.includes('urlTeste') ? sql`, ${limpo('te')}` : sql``}
    WHERE loja_id = ${lojaId} AND chave = ${chave}`);
  if (chave === 'INSTAGRAM' && novo.ativoOficial && novo.urlOficial) {
    await conferirEregistrar(db, { lojaId, chave, dominioOficial: cfg.dominioOficial, dominioTeste: cfg.dominioTeste, instagram: cfg.instagramEmpresa }, 'OFICIAL', novo.urlOficial);
  }
  // Sem URL no log (a URL é do site, mas o log nunca guarda texto livre): só a chave e o que mudou.
  await registrarAcao(db, { lojaId, tipo: 'LINK_EDITADO', usuarioId, detalhe: { chave, campos: mudou } });
  return (await lerLinks(db, lojaId)).find((l) => l.chave === chave)!;
}

// ───────────────────────── testar agora ─────────────────────────

export async function testarLink(db: Banco, lojaId: string, chave: ChaveLink, f?: typeof fetch): Promise<{ oficial?: ResultadoConferencia; teste?: ResultadoConferencia; link: LinkCadastro }> {
  const cfg = await lerConfigLinks(db, lojaId);
  const l = (await lerLinks(db, lojaId)).find((x) => x.chave === chave)!;
  const base = { lojaId, chave, dominioOficial: cfg.dominioOficial, dominioTeste: cfg.dominioTeste, instagram: cfg.instagramEmpresa };
  const r: { oficial?: ResultadoConferencia; teste?: ResultadoConferencia } = {};
  if (l.urlOficial) r.oficial = await conferirEregistrar(db, base, 'OFICIAL', l.urlOficial, f);
  if (l.urlTeste && chave !== 'INSTAGRAM') r.teste = await conferirEregistrar(db, base, 'TESTE', l.urlTeste, f);
  return { ...r, link: (await lerLinks(db, lojaId)).find((x) => x.chave === chave)! };
}

// ───────────────────────── histórico e relatório ─────────────────────────

const DIA_HOJE = sql`(NOW() AT TIME ZONE 'America/Sao_Paulo')::date`;

/** O que já foi registrado hoje (dia de Curitiba) para a conversa: base dos limites e da regra "não repetir a página". */
export async function lerHistoricoDia(db: Exec, lojaId: string, conversaId: string): Promise<EnvioRegistrado[]> {
  return linhas<EnvioRegistrado>(db, sql`
    SELECT momento_id AS "momentoId", momento, iniciativa, resultado, chave, url_canonica AS "urlCanonica"
      FROM wa_links_envios WHERE loja_id = ${lojaId} AND conversa_id = ${conversaId} AND dia = ${DIA_HOJE} ORDER BY criado_em, id`);
}

export interface RelatorioLinks {
  ambiente: 'TESTE' | 'REAL'; desde: string; ate: string;
  totais: { momentos: number; cartoes: number; falhas: number; lacunas: number };
  porChave: { chave: string; nome: string; enviadas: number; falhas: number }[];
  porMomento: { momento: Momento; momentos: number; cartoes: number }[];
  lacunas: { chave: string; nome: string; quantidade: number }[];
  observacao: string;
}

const diaIso = /^\d{4}-\d{2}-\d{2}$/;

/** Envios por modelo e momento, lacunas (modelos pedidos sem página, os mais pedidos primeiro) e falhas. Um ambiente por vez: teste e real nunca se misturam. */
export async function relatorioLinks(db: Exec, lojaId: string, f: { ambiente: 'TESTE' | 'REAL'; desde?: string; ate?: string }): Promise<RelatorioLinks> {
  const ate = f.ate && diaIso.test(f.ate) ? f.ate : hojeLoja();
  const desde = f.desde && diaIso.test(f.desde) ? f.desde : new Date(Date.parse(ate) - 29 * 86_400_000).toISOString().slice(0, 10);
  const filtro = sql`loja_id = ${lojaId} AND ambiente = ${f.ambiente} AND dia BETWEEN ${desde}::date AND ${ate}::date`;
  const porChave = await linhas<{ chave: string; enviadas: number; falhas: number; lacunas: number }>(db, sql`
    SELECT chave, COUNT(*) FILTER (WHERE resultado = 'ENVIADA')::int AS enviadas, COUNT(*) FILTER (WHERE resultado = 'FALHOU')::int AS falhas,
           COUNT(*) FILTER (WHERE resultado = 'SEM_PAGINA')::int AS lacunas
      FROM wa_links_envios WHERE ${filtro} AND chave IS NOT NULL GROUP BY chave`);
  const porMomento = await linhas<{ momento: Momento; momentos: number; cartoes: number }>(db, sql`
    SELECT momento, COUNT(DISTINCT momento_id) FILTER (WHERE resultado <> 'SEM_PAGINA')::int AS momentos,
           COUNT(DISTINCT mensagem_id) FILTER (WHERE resultado = 'ENVIADA')::int AS cartoes
      FROM wa_links_envios WHERE ${filtro} GROUP BY momento`);
  const nome = (c: string) => (TODAS_CHAVES as readonly string[]).includes(c) ? nomeDaChave(c as ChaveLink) : c;
  const ordemMomento = (m: Momento) => MOMENTOS.indexOf(m);
  const [t] = await linhas<{ momentos: number; cartoes: number; falhas: number; lacunas: number }>(db, sql`
    SELECT COUNT(DISTINCT momento_id) FILTER (WHERE resultado <> 'SEM_PAGINA')::int AS momentos, COUNT(DISTINCT mensagem_id) FILTER (WHERE resultado = 'ENVIADA')::int AS cartoes,
           COUNT(DISTINCT (momento_id::text || coalesce(url_canonica, ''))) FILTER (WHERE resultado = 'FALHOU')::int AS falhas, COUNT(*) FILTER (WHERE resultado = 'SEM_PAGINA')::int AS lacunas
      FROM wa_links_envios WHERE ${filtro}`);
  return {
    ambiente: f.ambiente, desde, ate, totais: t!,
    porChave: porChave.filter((c) => c.enviadas || c.falhas).map((c) => ({ chave: c.chave, nome: nome(c.chave), enviadas: c.enviadas, falhas: c.falhas })).sort((a, b) => b.enviadas - a.enviadas || a.nome.localeCompare(b.nome)),
    porMomento: porMomento.sort((a, b) => ordemMomento(a.momento) - ordemMomento(b.momento)),
    lacunas: porChave.filter((c) => c.lacunas).map((c) => ({ chave: c.chave, nome: nome(c.chave), quantidade: c.lacunas })).sort((a, b) => b.quantidade - a.quantidade || a.nome.localeCompare(b.nome)),
    observacao: 'Conta links enviados, por modelo e momento. Não liga clique a pessoa: a URL não leva dado pessoal. As visitas vindas do robô aparecem no site (parâmetro wa).',
  };
}

/**
 * Foto do cartão do Instagram quando o Site não tem imagem de prévia: a logo da empresa, servida por /api/whatsapp/logo-cartao/:lojaId
 * (público, só a logo). Usa PUBLIC_URL (padrão https://sistema.dhcpersianas.com.br) e precisa da logo cadastrada. Sem isso, null (o cartão não sai, nunca vai link pelado).
 */
export async function imagemPadraoLoja(db: Exec, cfg: ConfigWhatsapp, lojaId: string): Promise<string | null> {
  if (!cfg.urlPublica) return null;
  const [l] = await linhas<{ tem: boolean; versao: string | null }>(db, sql`SELECT (logo_dados IS NOT NULL) AS tem, extract(epoch FROM logo_atualizado_em)::bigint::text AS versao FROM lojas WHERE id = ${lojaId}`);
  if (!l?.tem) return null;
  return `${cfg.urlPublica}/api/whatsapp/logo-cartao/${lojaId}${l.versao ? `?v=${l.versao}` : ''}`;
}
