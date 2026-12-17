import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import type { Banco } from '../db/conexao.js';
import { hojeLoja } from '../pedidos/dias-uteis.js';
import { TZ } from '../agenda/intervalo.js';
import { carregarCompromissos } from '../logistica/compromissos.js';
import { CAT_DO_TIPO, hhmm, INTERVALO_MIN, JANELA, NOME_TIPO, PASSO, problemas, type Item, type Tipo } from '../logistica/regras.js';
import { gerarSugestoes, rotaDoDiaDe } from '../logistica/servico.js';
import type { DepsFase2 } from './api-v1-fase2.js';

/**
 * API da Gabrielly, item 6: Agenda inteligente, SÓ LEITURA. Mesmas regras e mesmo código da Agenda por proximidade da tela
 * (visita antes de instalação, 2h30 do fim ao início, exceção manhã+tarde). A base residencial do Presidente NUNCA sai aqui:
 * nem endereço, nem coordenada, nem traçado do mapa; só distâncias e tempos estimados. Nada é remarcado por estas rotas.
 */
export function registrarAgendaInteligente(x: DepsFase2) {
  const { app, r, ErroApi, ler, u } = x;
  const db = app.db as unknown as Banco;
  const agenda = { preHandler: exigir('medicoes.proprias') };
  const uuid = z.uuid();
  const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD).').refine((d) => !Number.isNaN(Date.parse(d)), 'Data inválida.');

  const REGRAS = {
    visitaAntesDaInstalacao: true, intervaloMinimoMin: INTERVALO_MIN, intervaloContadoDo: 'fim de um compromisso até o início do próximo',
    excecao: 'dois compromissos só por período (Manhã e Tarde) no mesmo dia não geram o aviso de intervalo; sobreposição sempre conflita',
    janelaDoDia: `${hhmm(JANELA.de)} a ${hhmm(JANELA.ate)}`, estimado: 'tempos e km são estimativas (sem trânsito)',
  };

  /** Presidente ativo da empresa: dono da base e da rota que a logística considera. */
  async function presidenteDaLoja(lojaId: string): Promise<string | null> {
    const { rows } = await db.execute(sql`SELECT id FROM usuarios WHERE loja_id = ${lojaId} AND perfil = 'ADMIN' AND ativo ORDER BY criado_em LIMIT 1`);
    return (rows[0] as { id: string } | undefined)?.id ?? null;
  }

  r.get('/api/v1/agenda/sugestoes', agenda, async (req) => {
    const hoje = hojeLoja();
    const q = ler(z.object({ de: dia.optional(), ate: dia.optional() }), req.query);
    const de = q.de ?? hoje;
    const ate = q.ate ?? new Date(Date.parse(`${de}T12:00:00Z`) + 6 * 864e5).toISOString().slice(0, 10);
    if (ate < de) throw new ErroApi('A data final não pode ser antes da inicial.', 400, 'VALIDACAO');
    const s = await gerarSugestoes(db, { lojaId: u(req).lojaId, de, ate, modo: 'CACHE' });
    return {
      periodo: { de, ate }, regras: REGRAS, baseCadastrada: !s.semBase, baseLocalizada: !s.semBase && !s.baseSemLocalizacao,
      total: s.sugestoes.length, sugestoes: s.sugestoes, pendentesDeDistancia: s.pendentes, semLocalizacao: s.semLocalizacao,
      aviso: 'Só sugestões: nada é remarcado por aqui. Aceitar continua na tela, com a confirmação do Presidente.',
    };
  });

  r.get('/api/v1/agenda/rota', agenda, async (req) => {
    const q = ler(z.object({ dia: dia.default(() => hojeLoja()), responsavel: uuid.optional() }), req.query);
    const resp = q.responsavel ?? await presidenteDaLoja(u(req).lojaId);
    if (!resp) throw new ErroApi('Esta empresa não tem Presidente ativo para a rota.', 404, 'NAO_ENCONTRADO');
    const rota = await rotaDoDiaDe(db, u(req).lojaId, resp, q.dia);
    return {
      dia: rota.dia, regras: REGRAS, baseCadastrada: !rota.semBase, baseLocalizada: !rota.semBase && !rota.baseSemLocalizacao,
      paradas: rota.paradas.map((p, i) => ({
        ordem: i + 1, tipo: p.tipo, nomeTipo: p.nomeTipo, id: p.id, rotulo: p.rotulo, endereco: p.endereco, de: p.de, ate: p.ate, bloco: p.bloco,
        semLocalizacao: p.semLocalizacao, aproximada: p.aproximada, trechoKm: p.trechoKm, trechoMin: p.trechoMin,
      })),
      volta: rota.volta, total: rota.total, estimado: true,
    };
  });

  /**
   * Janelas livres de um dia para um compromisso de certa duração, pelas MESMAS regras da Agenda (problemas() da logística):
   * sobreposição, 2h30 do fim ao início, exceção manhã+tarde e visita antes da instalação. Devolve faixas de HORÁRIO DE INÍCIO possíveis.
   */
  r.get('/api/v1/agenda/janelas-livres', agenda, async (req) => {
    const q = ler(z.object({
      dia, duracaoHoras: z.coerce.number().gt(0).max(12).default(1), tipo: z.enum(['MEDICAO', 'INSTALACAO', 'REUNIAO', 'TERCEIRIZADO']).default('INSTALACAO'),
      responsavel: uuid.optional(),
    }), req.query);
    const lojaId = u(req).lojaId;
    const resp = q.responsavel ?? u(req).id;
    const { rows: ok } = await db.execute(sql`SELECT 1 FROM usuarios WHERE id = ${resp} AND loja_id = ${lojaId} AND ativo`);
    if (!ok.length) throw new ErroApi('Responsável não encontrado (ou inativo).', 404, 'NAO_ENCONTRADO');
    const comps = await carregarCompromissos(db, { lojaId, de: q.dia, ate: q.dia, responsavelId: resp });
    const ocupados = comps.map((c) => c.item);
    const dur = Math.round(q.duracaoHoras * 60);
    const tipo = q.tipo as Tipo;
    const hoje = hojeLoja();
    const agora = new Date();
    const agoraMin = q.dia === hoje
      ? Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(agora).split(':')[0]) * 60
        + Number(new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hour12: false }).format(agora).split(':')[1])
      : null;
    const inicios: number[] = [];
    for (let ini = JANELA.de; ini + dur <= JANELA.ate; ini += PASSO) {
      if (q.dia < hoje) break;
      if (agoraMin !== null && ini < agoraMin + 60) continue;
      const mov: Item = {
        chave: 'NOVO', tipo, id: '', cat: CAT_DO_TIPO[tipo], responsavelId: resp, dia: q.dia, ini, fim: ini + dur, bloco: false, periodo: null,
        ponto: null, aproximado: false, rotulo: 'novo', endereco: '', assinatura: '',
      };
      if (!problemas(mov, ocupados).length) inicios.push(ini);
    }
    const faixas: { inicioDe: string; inicioAte: string; terminaAte: string }[] = [];
    for (const i of inicios) {
      const ult = faixas[faixas.length - 1];
      const ultFim = ult ? Number(ult.inicioAte.slice(0, 2)) * 60 + Number(ult.inicioAte.slice(3)) : -1;
      if (ult && i - ultFim === PASSO) { ult.inicioAte = hhmm(i); ult.terminaAte = hhmm(i + dur); } else faixas.push({ inicioDe: hhmm(i), inicioAte: hhmm(i), terminaAte: hhmm(i + dur) });
    }
    return {
      dia: q.dia, responsavelId: resp, tipo: q.tipo, nomeTipo: NOME_TIPO[tipo], duracaoHoras: q.duracaoHoras, regras: REGRAS,
      janelasLivres: faixas, iniciosPossiveis: inicios.map(hhmm), passoMin: PASSO,
      ocupados: ocupados.map((i) => ({ tipo: i.tipo, nomeTipo: NOME_TIPO[i.tipo], rotulo: i.rotulo, de: hhmm(i.ini), ate: hhmm(i.fim), bloco: i.bloco, periodo: i.periodo })),
      aviso: 'inicioDe/inicioAte são os horários em que o compromisso pode COMEÇAR; terminaAte é o fim se começar no último horário da faixa.',
    };
  });
}
