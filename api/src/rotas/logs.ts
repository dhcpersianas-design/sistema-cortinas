import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { exigir } from '../auth/plugin.js';
import { AUDITORIA_DIAS, consultar, registrar, usuariosDoLog } from '../auditoria/servico.js';
import { NOMES_TIPO } from '../auditoria/regras.js';
import { NOMES_PERFIL, pode } from '../auth/permissoes.js';

const filtro = z.object({
  usuarioId: z.uuid().optional(),
  tipo: z.enum(Object.keys(NOMES_TIPO) as [string, ...string[]]).optional(),
  de: z.iso.date().optional(),
  ate: z.iso.date().optional(),
  busca: z.string().trim().max(80).optional(),
  pagina: z.coerce.number().int().min(1).max(10000).default(1),
});
const POR_PAGINA = 50;
const LIMITE_EXPORTAR = 50_000;

/** Evita que uma célula comece com = + - @ (fórmula ao abrir no Excel). */
function celula(v: unknown): string {
  let t = v === null || v === undefined ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(t)) t = `'${t}`;
  return `"${t.replace(/"/g, '""')}"`;
}

/** Consulta do log de auditoria: Administrador consulta e exporta; Gerente Geral só consulta. Ninguém altera nem apaga por aqui. */
export async function rotasLogs(app: FastifyInstance) {
  app.get('/api/logs', { preHandler: exigir('logs.ver') }, async (req, res) => {
    const q = filtro.safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Filtro inválido.' });
    const { pagina, ...f } = q.data;
    const r = await consultar(app.db, { ...f, lojaId: req.usuario!.lojaId }, POR_PAGINA, (pagina - 1) * POR_PAGINA);
    return {
      ...r, pagina, porPagina: POR_PAGINA, dias: AUDITORIA_DIAS,
      tipos: Object.entries(NOMES_TIPO).map(([id, nome]) => ({ id, nome })),
      usuarios: await usuariosDoLog(app.db, req.usuario!.lojaId),
      podeExportar: pode(req.usuario!, 'logs.exportar'),
    };
  });

  app.get('/api/logs/exportar.csv', { preHandler: exigir('logs.exportar') }, async (req, res) => {
    const q = filtro.omit({ pagina: true }).safeParse(req.query);
    if (!q.success) return res.code(400).send({ erro: 'Filtro inválido.' });
    const { registros } = await consultar(app.db, { ...q.data, lojaId: req.usuario!.lojaId }, LIMITE_EXPORTAR, 0);
    const linhas = [['Data/hora', 'Usuário', 'Perfil', 'Empresa', 'Tipo', 'Ação', 'Alvo', 'Detalhes'].map(celula).join(';')];
    for (const r of registros as Record<string, unknown>[]) {
      linhas.push([
        new Date(r.em as string).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' }), r.usuario,
        NOMES_PERFIL[r.perfil as keyof typeof NOMES_PERFIL] ?? r.perfil, r.empresa,
        NOMES_TIPO[r.tipo as keyof typeof NOMES_TIPO] ?? r.tipo, r.acao, r.alvo, r.detalhes ? JSON.stringify(r.detalhes) : '',
      ].map(celula).join(';'));
    }
    await registrar(app.db, { tipo: 'SISTEMA', acao: 'Log de auditoria exportado', detalhes: { linhas: registros.length }, usuario: req.usuario, ip: req.ip }, app.log);
    return res.header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="logs-${new Date().toISOString().slice(0, 10)}.csv"`)
      .header('cache-control', 'no-store')
      .send('﻿' + linhas.join('\r\n'));
  });
}
