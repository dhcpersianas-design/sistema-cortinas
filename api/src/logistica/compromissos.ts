import { sql } from 'drizzle-orm';
import type { Banco } from '../db/conexao.js';
import { duracaoEfetiva, horaEfetiva, inicioTerceirizado, TZ, type Periodo } from '../agenda/intervalo.js';
import { CAT_DO_TIPO, chavePonto, type Item, type Tipo } from './regras.js';
import type { Endereco } from './provedores.js';

/**
 * Compromissos da Agenda (medição, instalação do pedido, reunião e serviço terceirizado) com o endereço que VALE para cada um:
 * o do cadastro (cliente, serviço ou local da reunião) ou, se o compromisso tiver endereço próprio, o dele (sem mexer no cadastro do cliente).
 * Sempre filtrados por empresa (loja_id).
 */
export type Local = {
  proprio: boolean; lat: number | null; lon: number | null; origem: 'CEP' | 'ENDERECO' | 'MANUAL' | null;
  status: 'PENDENTE' | 'OK' | 'SEM_LOCALIZACAO'; enderecoChave: string | null; tentativas: number; tentarApos: string | null; existe: boolean;
};
export type Comp = {
  item: Item; lojaId: string; criadorId: string | null; responsavelPerfil: string | null;
  /** Endereço que vale (próprio ou do cadastro) e o do cadastro. */
  endereco: Endereco; cadastro: Endereco; local: Local;
  /** Chave do endereço que vale hoje (para saber se o ponto guardado ficou velho). */
  chaveEndereco: string;
  /** Há alguma informação de endereço para procurar? */
  temEndereco: boolean;
};

const semAcento = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const norm = (s?: string | null) => semAcento((s ?? '').toLowerCase()).replace(/[^a-z0-9]+/g, ' ').trim();
export function chaveEndereco(e: Endereco): string {
  return [(e.cep ?? '').replace(/\D/g, ''), norm(e.logradouro), norm(e.numero), norm(e.bairro), norm(e.cidade), norm(e.uf), norm(e.texto)].join('|');
}
export const temEnderecoUtil = (e: Endereco) => (e.cep ?? '').replace(/\D/g, '').length === 8 || !!norm(e.logradouro) || !!norm(e.texto);
export function textoEndereco(e: Endereco): string {
  const rua = [e.logradouro ?? e.texto, e.numero].map((x) => x?.trim()).filter(Boolean).join(', ');
  const cidade = [e.cidade, e.uf].map((x) => x?.trim()).filter(Boolean).join('/');
  return [rua, e.bairro?.trim(), cidade, e.cep?.trim()].filter(Boolean).join(' - ');
}

type Linha = {
  cod: Tipo; id: string; loja_id: string; resp: string | null; criador: string | null; i: Date | string; d: number; bloco: boolean; periodo: Periodo | null; rotulo: string;
  cep: string | null; logradouro: string | null; numero: string | null; bairro: string | null; cidade: string | null; uf: string | null; texto: string | null;
  dia: string; min_ini: number; resp_perfil: string | null;
  lc_existe: boolean | null; lc_proprio: boolean | null; lc_cep: string | null; lc_logradouro: string | null; lc_numero: string | null; lc_bairro: string | null; lc_cidade: string | null; lc_uf: string | null;
  lc_lat: number | null; lc_lon: number | null; lc_origem: Local['origem']; lc_status: Local['status'] | null; lc_chave: string | null; lc_tentativas: number | null; lc_tentar_apos: Date | string | null;
};

export type Filtro = {
  lojaId?: string | null; de?: string; ate?: string; tipo?: Tipo; id?: string; responsavelId?: string | null;
  /** Só compromissos cujo responsável é Presidente (a base é dele; Funcionário não entra na logística). */
  soPresidente?: boolean;
};

export async function carregarCompromissos(db: Banco, f: Filtro): Promise<Comp[]> {
  const { rows } = await db.execute(sql`
    WITH c AS (
      SELECT 'MEDICAO'::text AS cod, m.id, m.loja_id, m.tecnico_id AS resp, m.criado_por_id AS criador, m.data_agendada AS i, COALESCE(m.duracao_horas, 1)::float8 AS d,
             false AS bloco, NULL::text AS periodo, cl.nome_completo::text AS rotulo,
             cl.cep::text AS cep, cl.logradouro::text AS logradouro, cl.numero::text AS numero, cl.bairro::text AS bairro, cl.cidade::text AS cidade, cl.uf::text AS uf, NULL::text AS texto
        FROM medicoes m JOIN clientes cl ON cl.id = m.cliente_id WHERE m.status = 'AGENDADA'
      UNION ALL
      SELECT 'INSTALACAO', p.id, p.loja_id, p.vendedor_id, NULL, p.data_instalacao_agendada, COALESCE(p.instalacao_duracao_horas, 2)::float8, false, NULL, cl.nome_completo,
             cl.cep, cl.logradouro, cl.numero, cl.bairro, cl.cidade, cl.uf, NULL
        FROM pedidos p JOIN clientes cl ON cl.id = p.cliente_id WHERE p.status_operacional = 'INSTALACAO_AGENDADA' AND p.data_instalacao_agendada IS NOT NULL
      UNION ALL
      SELECT 'REUNIAO', r.id, r.loja_id, r.responsavel_id, r.criado_por_id, r.data_inicio, COALESCE(r.duracao_horas, 1)::float8, false, NULL, r.titulo,
             cl.cep, cl.logradouro, cl.numero, cl.bairro, cl.cidade, cl.uf, r.local
        FROM reunioes r LEFT JOIN clientes cl ON cl.id = r.cliente_id WHERE r.status = 'AGENDADA'
      UNION ALL
      SELECT 'TERCEIRIZADO', s.id, s.loja_id, s.responsavel_id, s.criado_por_id, ${inicioTerceirizado('s')}, ${duracaoEfetiva('s')}, (s.hora_inicio IS NULL AND s.periodo IS NOT NULL), s.periodo, s.cliente,
             NULL, NULL, s.numero, NULL, NULL, NULL, s.endereco
        FROM servicos_terceirizados s WHERE s.status = 'A_RECEBER' AND s.situacao <> 'CANCELADO' AND ${horaEfetiva('s')} IS NOT NULL)
    SELECT c.cod, c.id, c.loja_id, c.resp, c.criador, c.i, c.d, c.bloco, c.periodo, c.rotulo, c.cep, c.logradouro, c.numero, c.bairro, c.cidade, c.uf, c.texto,
           to_char(c.i AT TIME ZONE ${TZ}, 'YYYY-MM-DD') AS dia,
           (extract(hour FROM c.i AT TIME ZONE ${TZ}) * 60 + extract(minute FROM c.i AT TIME ZONE ${TZ}))::int AS min_ini,
           u.perfil::text AS resp_perfil,
           (lc.compromisso_id IS NOT NULL) AS lc_existe, lc.proprio AS lc_proprio, lc.cep AS lc_cep, lc.logradouro AS lc_logradouro, lc.numero AS lc_numero, lc.bairro AS lc_bairro,
           lc.cidade AS lc_cidade, lc.uf AS lc_uf, lc.lat AS lc_lat, lc.lon AS lc_lon, lc.origem AS lc_origem, lc.status AS lc_status, lc.endereco_chave AS lc_chave,
           lc.tentativas AS lc_tentativas, lc.tentar_apos AS lc_tentar_apos
      FROM c
      LEFT JOIN usuarios u ON u.id = c.resp
      LEFT JOIN locais_compromisso lc ON lc.tipo = c.cod AND lc.compromisso_id = c.id AND lc.loja_id = c.loja_id
     WHERE (${f.lojaId ?? null}::uuid IS NULL OR c.loja_id = ${f.lojaId ?? null}::uuid)
       AND (${f.tipo ?? null}::text IS NULL OR c.cod = ${f.tipo ?? null}::text)
       AND (${f.id ?? null}::uuid IS NULL OR c.id = ${f.id ?? null}::uuid)
       AND (${f.responsavelId ?? null}::uuid IS NULL OR c.resp = ${f.responsavelId ?? null}::uuid)
       AND (${!f.soPresidente}::boolean OR (u.perfil = 'ADMIN' AND u.ativo))
       AND (${f.de ?? null}::date IS NULL OR (c.i AT TIME ZONE ${TZ})::date >= ${f.de ?? null}::date)
       AND (${f.ate ?? null}::date IS NULL OR (c.i AT TIME ZONE ${TZ})::date <= ${f.ate ?? null}::date)
     ORDER BY c.i`);
  return (rows as unknown as Linha[]).map(montar);
}

function montar(r: Linha): Comp {
  const cadastro: Endereco = { cep: r.cep, logradouro: r.logradouro, numero: r.numero, bairro: r.bairro, cidade: r.cidade, uf: r.uf, texto: r.texto };
  const proprio = !!r.lc_proprio;
  const endereco: Endereco = proprio
    ? { cep: r.lc_cep, logradouro: r.lc_logradouro, numero: r.lc_numero, bairro: r.lc_bairro, cidade: r.lc_cidade, uf: r.lc_uf, texto: null }
    : cadastro;
  const chave = chaveEndereco(endereco);
  const local: Local = {
    existe: !!r.lc_existe, proprio, lat: r.lc_lat, lon: r.lc_lon, origem: r.lc_origem, status: r.lc_status ?? 'PENDENTE', enderecoChave: r.lc_chave,
    tentativas: r.lc_tentativas ?? 0, tentarApos: r.lc_tentar_apos ? new Date(r.lc_tentar_apos).toISOString() : null,
  };
  // Ponto vale se foi ajustado à mão (manda sobre o automático) ou se foi calculado para o endereço que vale hoje.
  const valido = local.status === 'OK' && local.lat !== null && local.lon !== null && (local.origem === 'MANUAL' || local.enderecoChave === chave);
  const ini = r.min_ini, fim = ini + Math.round(Number(r.d) * 60);
  const ponto = valido ? { lat: local.lat!, lon: local.lon! } : null;
  const pontoChave = local.origem === 'MANUAL' && ponto ? `M${chavePonto(ponto)}` : chave;
  return {
    lojaId: r.loja_id, criadorId: r.criador, responsavelPerfil: r.resp_perfil, endereco, cadastro, local, chaveEndereco: chave, temEndereco: temEnderecoUtil(endereco),
    item: {
      chave: `${r.cod}:${r.id}`, tipo: r.cod, id: r.id, cat: CAT_DO_TIPO[r.cod], responsavelId: r.resp ?? '', dia: r.dia, ini, fim,
      bloco: !!r.bloco, periodo: r.periodo, ponto, aproximado: !!ponto && local.origem === 'CEP', rotulo: r.rotulo, endereco: textoEndereco(endereco),
      assinatura: `${r.dia}|${ini}|${fim}|${pontoChave}`,
    },
  };
}
