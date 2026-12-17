import { sql } from 'drizzle-orm';
import { createRequire } from 'node:module';
import type { Banco } from '../db/conexao.js';
import { inicioTerceirizado, horaEfetiva, TZ } from '../agenda/intervalo.js';

// web-push é CommonJS: o require evita diferença de importação entre o servidor e os testes.
const webpush = createRequire(import.meta.url)('web-push') as typeof import('web-push');

/**
 * Avisos no celular da Agenda (push web/PWA, Gabriel, 16/12/2026): na véspera às 18h e 1 hora antes de cada compromisso, com cliente,
 * horário e endereço. Quem recebe: o responsável pelo compromisso (se tiver ativado no aparelho) e, se o Presidente ligar, todos da empresa.
 * As chaves VAPID são geradas pelo sistema e ficam no banco (nada para configurar). Dados sempre da empresa (loja_id) do compromisso.
 */
export type Mensagem = { title: string; body: string; url: string; tag: string };
export type Inscricao = { endpoint: string; p256dh: string; auth: string };
/** Resultado do envio: 'ok', 'expirada' (aparelho não existe mais: apagar) ou 'erro'. */
export type Envio = (i: Inscricao, m: Mensagem, ttlSegundos: number) => Promise<'ok' | 'expirada' | 'erro'>;

let chavesCache: { publica: string; privada: string } | null = null;
export async function chavesVapid(db: Banco): Promise<{ publica: string; privada: string }> {
  if (chavesCache) return chavesCache;
  let { rows } = await db.execute(sql`SELECT publica, privada FROM push_chaves WHERE id = 1`);
  if (!rows[0]) {
    const k = webpush.generateVAPIDKeys();
    await db.execute(sql`INSERT INTO push_chaves (id, publica, privada) VALUES (1, ${k.publicKey}, ${k.privateKey}) ON CONFLICT (id) DO NOTHING`);
    ({ rows } = await db.execute(sql`SELECT publica, privada FROM push_chaves WHERE id = 1`));
  }
  chavesCache = rows[0] as { publica: string; privada: string };
  return chavesCache;
}
export const limparCacheChaves = () => { chavesCache = null; };

const ASSUNTO = process.env.PUBLIC_URL?.startsWith('https://') ? process.env.PUBLIC_URL : 'https://sistema.dhcpersianas.com.br';

/** Envio real (web-push). Nos testes é trocado por um de mentira. */
let envio: Envio = async (i, m, ttl) => {
  // Lazy: precisa do banco para as chaves; ver enviarPorBanco.
  void i; void m; void ttl; return 'erro';
};
export function definirEnvio(e: Envio | null, db?: Banco) {
  envio = e ?? (async (i, m, ttl) => {
    const k = await chavesVapid(db!);
    try {
      await webpush.sendNotification({ endpoint: i.endpoint, keys: { p256dh: i.p256dh, auth: i.auth } }, JSON.stringify(m),
        { TTL: ttl, urgency: 'high', vapidDetails: { subject: ASSUNTO, publicKey: k.publica, privateKey: k.privada } });
      return 'ok';
    } catch (err) {
      const status = (err as { statusCode?: number }).statusCode;
      return status === 404 || status === 410 ? 'expirada' : 'erro';
    }
  });
}

async function enviarA(db: Banco, subs: { id: string; endpoint: string; p256dh: string; auth: string }[], m: Mensagem, ttl: number): Promise<number> {
  let ok = 0;
  for (const s of subs) {
    const r = await envio(s, m, ttl);
    if (r === 'ok') ok++;
    else if (r === 'expirada') await db.execute(sql`DELETE FROM push_inscricoes WHERE id = ${s.id}`);
  }
  return ok;
}

export async function inscrever(db: Banco, u: { id: string; lojaId: string; perfil: string }, i: Inscricao & { receberTodos?: boolean; agente?: string | null }) {
  const todos = Boolean(i.receberTodos) && u.perfil === 'ADMIN';
  await db.execute(sql`INSERT INTO push_inscricoes (loja_id, usuario_id, endpoint, p256dh, auth, receber_todos, agente)
    VALUES (${u.lojaId}, ${u.id}, ${i.endpoint}, ${i.p256dh}, ${i.auth}, ${todos}, ${i.agente?.slice(0, 200) ?? null})
    ON CONFLICT (endpoint) DO UPDATE SET loja_id = EXCLUDED.loja_id, usuario_id = EXCLUDED.usuario_id, p256dh = EXCLUDED.p256dh,
      auth = EXCLUDED.auth, receber_todos = EXCLUDED.receber_todos, agente = EXCLUDED.agente`);
  return { receberTodos: todos };
}
export async function desinscrever(db: Banco, usuarioId: string, endpoint: string) {
  await db.execute(sql`DELETE FROM push_inscricoes WHERE endpoint = ${endpoint} AND usuario_id = ${usuarioId}`);
}
export async function estadoAparelho(db: Banco, usuarioId: string, endpoint: string) {
  const { rows } = await db.execute(sql`SELECT receber_todos AS "receberTodos" FROM push_inscricoes WHERE endpoint = ${endpoint} AND usuario_id = ${usuarioId}`);
  const r = rows[0] as { receberTodos: boolean } | undefined;
  return { ativo: Boolean(r), receberTodos: r?.receberTodos ?? false };
}
export async function definirReceberTodos(db: Banco, u: { id: string; perfil: string }, endpoint: string, valor: boolean) {
  await db.execute(sql`UPDATE push_inscricoes SET receber_todos = ${valor && u.perfil === 'ADMIN'} WHERE endpoint = ${endpoint} AND usuario_id = ${u.id}`);
}
export async function enviarTeste(db: Banco, usuarioId: string): Promise<number> {
  const { rows } = await db.execute(sql`SELECT id, endpoint, p256dh, auth FROM push_inscricoes WHERE usuario_id = ${usuarioId}`);
  return enviarA(db, rows as never, { title: 'Avisos da Agenda ativados', body: 'Você vai receber o aviso na véspera às 18h e 1 hora antes de cada compromisso.', url: '/agenda', tag: 'teste' }, 600);
}

type Comp = { cod: string; tipo: string; id: string; lojaId: string; responsavelId: string; ini: Date; cliente: string; endereco: string | null };
const NOME: Record<string, string> = { MEDICAO: 'Medição', INSTALACAO: 'Instalação', REUNIAO: 'Reunião', TERCEIRIZADO: 'Serviço terceirizado' };

const hmSP = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
const diaSP = (d: Date) => new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(d);
const horaCheiaSP = (d: Date) => Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', hour12: false }).format(d)) % 24;

/** Compromissos que começam nas próximas 36 h (qualquer empresa; cada um carrega a sua loja_id). */
async function proximosCompromissos(db: Banco, agora: Date): Promise<Comp[]> {
  const ate = new Date(agora.getTime() + 36 * 3600_000);
  const { rows } = await db.execute(sql`
    WITH c AS (
      SELECT 'MEDICAO' AS cod, m.id, m.loja_id AS "lojaId", m.tecnico_id AS "responsavelId", m.data_agendada AS ini, cl.nome_completo AS cliente,
             NULLIF(CONCAT_WS(', ', NULLIF(CONCAT_WS(' ', cl.logradouro, cl.numero), ''), cl.bairro, cl.cidade), '') AS endereco
        FROM medicoes m JOIN clientes cl ON cl.id = m.cliente_id WHERE m.status = 'AGENDADA'
      UNION ALL
      SELECT 'INSTALACAO', p.id, p.loja_id, p.vendedor_id, p.data_instalacao_agendada, cl.nome_completo,
             NULLIF(CONCAT_WS(', ', NULLIF(CONCAT_WS(' ', cl.logradouro, cl.numero), ''), cl.bairro, cl.cidade), '')
        FROM pedidos p JOIN clientes cl ON cl.id = p.cliente_id WHERE p.status_operacional = 'INSTALACAO_AGENDADA'
      UNION ALL
      SELECT 'REUNIAO', r.id, r.loja_id, r.responsavel_id, r.data_inicio, COALESCE(cl.nome_completo, r.titulo), r.local
        FROM reunioes r LEFT JOIN clientes cl ON cl.id = r.cliente_id WHERE r.status = 'AGENDADA'
      UNION ALL
      SELECT 'TERCEIRIZADO', s.id, s.loja_id, s.responsavel_id, ${inicioTerceirizado('s')}, s.cliente, CONCAT_WS(', ', s.endereco, s.numero)
        FROM servicos_terceirizados s WHERE s.status = 'A_RECEBER' AND s.situacao <> 'CANCELADO' AND s.responsavel_id IS NOT NULL AND ${horaEfetiva('s')} IS NOT NULL)
    SELECT cod, id, "lojaId", "responsavelId", ini, cliente, endereco FROM c
     WHERE ini > ${agora.toISOString()}::timestamptz AND ini <= ${ate.toISOString()}::timestamptz AND "responsavelId" IS NOT NULL`);
  return (rows as (Omit<Comp, 'tipo' | 'ini'> & { ini: Date | string })[]).map((r) => ({ ...r, tipo: NOME[r.cod]!, ini: new Date(r.ini) }));
}

/**
 * Envia os lembretes que já venceram e ainda não saíram. Um lembrete só sai uma vez por pessoa (controle em agenda_lembretes).
 * - UMA_HORA: quando falta 1 hora ou menos para o início.
 * - VESPERA: na noite da véspera, a partir das 18h (se o compromisso foi marcado depois disso, só sai o de 1 hora).
 */
export async function enviarLembretes(db: Banco, agora = new Date()): Promise<number> {
  const comps = await proximosCompromissos(db, agora);
  let enviados = 0;
  for (const c of comps) {
    const falta = c.ini.getTime() - agora.getTime();
    const ontemDoInicio = diaSP(new Date(c.ini.getTime() - 24 * 3600_000));
    let lembrete: 'UMA_HORA' | 'VESPERA' | null = null;
    if (falta <= 3600_000) lembrete = 'UMA_HORA';
    else if (diaSP(agora) === ontemDoInicio && horaCheiaSP(agora) >= 18) lembrete = 'VESPERA';
    if (!lembrete) continue;
    const { rows: subs } = await db.execute(sql`
      SELECT id, usuario_id AS "usuarioId", endpoint, p256dh, auth FROM push_inscricoes
       WHERE loja_id = ${c.lojaId} AND (usuario_id = ${c.responsavelId} OR receber_todos)`);
    const lista = subs as { id: string; usuarioId: string; endpoint: string; p256dh: string; auth: string }[];
    const porPessoa = new Map<string, typeof lista>();
    for (const s of lista) porPessoa.set(s.usuarioId, [...(porPessoa.get(s.usuarioId) ?? []), s]);
    const quando = lembrete === 'UMA_HORA' ? `Em 1 hora (${hmSP(c.ini)})` : `Amanhã às ${hmSP(c.ini)}`;
    const m: Mensagem = {
      title: `${quando} · ${c.tipo}`, body: [c.cliente, c.endereco].filter(Boolean).join(' — '), url: '/agenda', tag: `${c.cod}-${c.id}-${lembrete}`,
    };
    for (const [usuarioId, aparelhos] of porPessoa) {
      // Reserva o lembrete antes de enviar: se o servidor reiniciar no meio, ele não sai duas vezes.
      const { rows } = await db.execute(sql`INSERT INTO agenda_lembretes (loja_id, tipo, compromisso_id, usuario_id, lembrete, inicio)
        VALUES (${c.lojaId}, ${c.cod}, ${c.id}, ${usuarioId}, ${lembrete}, ${c.ini.toISOString()}::timestamptz) ON CONFLICT DO NOTHING RETURNING 1`);
      if (!rows[0]) continue;
      enviados += await enviarA(db, aparelhos, m, lembrete === 'UMA_HORA' ? 3600 : 6 * 3600);
    }
  }
  await db.execute(sql`DELETE FROM agenda_lembretes WHERE inicio < NOW() - INTERVAL '3 days'`);
  return enviados;
}

export function agendarLembretesAgenda(opts: { db: Banco; log: { info: (m: string) => void; error: (m: unknown) => void } }): void {
  definirEnvio(null, opts.db);
  let rodando = false;
  const rodar = () => {
    if (rodando) return;
    rodando = true;
    enviarLembretes(opts.db).then((n) => { if (n) opts.log.info(`Lembretes da Agenda: ${n} aviso(s) enviados ao celular.`); })
      .catch((e) => opts.log.error(e)).finally(() => { rodando = false; });
  };
  setTimeout(rodar, 45_000).unref();
  setInterval(rodar, 60_000).unref();
}
